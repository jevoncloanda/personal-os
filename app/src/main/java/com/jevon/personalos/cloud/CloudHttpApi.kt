package com.jevon.personalos.cloud

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParseException
import com.google.gson.JsonParser
import com.jevon.personalos.sync.SyncRejected
import com.jevon.personalos.sync.SyncWire
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.io.InterruptedIOException
import java.net.Proxy
import java.time.Instant
import java.time.format.DateTimeParseException
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val MAX_RESPONSE_BYTES = 1024L * 1024

internal class CloudHttpApi(url: String, override val environment: CloudEnvironment) :
    CloudSyncGateway, CloudCalendarGateway {
    private val base = url.toHttpUrl()
    override val origin = "${environment.wireValue}|${base.scheme}://${base.host}:${base.port}"

    init {
        require(base.username.isEmpty() && base.password.isEmpty() && base.encodedPath == "/")
        require(base.query == null && base.fragment == null)
        require(
            if (environment == CloudEnvironment.DEVELOPMENT) {
                base.host == "127.0.0.1" && base.scheme == "http" && base.port == 3026
            } else {
                base.isHttps
            }
        )
    }

    private val client = OkHttpClient.Builder()
        .apply { if (environment == CloudEnvironment.DEVELOPMENT) proxy(Proxy.NO_PROXY) }
        .callTimeout(8, TimeUnit.SECONDS)
        .connectTimeout(4, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()

    override suspend fun capabilities() = request("auth/capabilities") { body ->
        val json = body.asJsonObject
        val reported = CloudEnvironment.entries.firstOrNull { it.wireValue == json.text("environment") }
            ?: throw CloudFailure(CloudProblem.WRONG_ENVIRONMENT)
        CloudCapabilities(
            reported, json.boolean("registrationAllowed"),
            json.has("calendarSubscriptions") && json.boolean("calendarSubscriptions"),
        )
    }

    override suspend fun login(email: String, password: String, deviceName: String) =
        request("auth/login", "POST", json = credentials(email, password, deviceName), decode = ::tokens)

    override suspend fun register(email: String, password: String, deviceName: String) =
        request(
            "auth/register", "POST", status = 201,
            json = credentials(email, password, deviceName), decode = ::tokens,
        )

    override suspend fun refresh(refreshToken: String) = request(
        "auth/refresh", "POST",
        json = JsonObject().apply { addProperty("refreshToken", refreshToken) },
        decode = ::tokens,
    )

    override suspend fun logout(accessToken: String) =
        request("auth/logout", "POST", status = 204, token = accessToken) { Unit }

    override suspend fun currentUser(accessToken: String) = request("auth/me", token = accessToken) {
        val json = it.asJsonObject
        require(json.text("status") == "active")
        CloudUser(json.id("id"), json.text("email").also { email ->
            require(email.isNotBlank() && email.length <= 254)
        })
    }

    override suspend fun devices(accessToken: String) = request("devices", token = accessToken) {
        it.asJsonArray.map { element ->
            val json = element.asJsonObject
            CloudDevice(
                json.id("id"),
                json.text("deviceName").also { name -> require(name.isNotBlank()) },
                Instant.parse(json.text("lastUsedAt")),
                Instant.parse(json.text("expiresAt")),
                json.boolean("current"),
            )
        }
    }

    override suspend fun revokeDevice(accessToken: String, deviceId: String) = request(
        "devices/${canonicalId(deviceId)}", "DELETE", status = 204, token = accessToken,
    ) { Unit }

    override suspend fun push(accessToken: String, body: JsonObject) = request(
        "sync/push", "POST", json = body, token = accessToken,
    ) { SyncWire.readReceipts(it.asJsonObject) }

    override suspend fun pull(accessToken: String, after: Long, through: Long?) = request(
        "sync/pull", token = accessToken,
        query = buildMap {
            put("after", after.toString())
            put("limit", "10")
            if (through != null) put("through", through.toString())
        },
    ) { SyncWire.readPage(it.asJsonObject) }

    override suspend fun summary(accessToken: String) = request(
        "sync/summary", token = accessToken,
    ) { SyncWire.readSummary(it.asJsonObject) }

    override suspend fun calendarSubscription(accessToken: String) = request(
        "calendar/subscription", token = accessToken, decode = ::calendar,
    )

    override suspend fun saveCalendar(accessToken: String, options: CalendarOptions) = request(
        "calendar/subscription", "PUT", token = accessToken,
        json = JsonObject().apply {
            addProperty("includeEvents", options.includeEvents)
            addProperty("includeReminders", options.includeReminders)
            addProperty("includeRenewals", options.includeRenewals)
        },
        decode = ::calendar,
    )

    override suspend fun regenerateCalendar(accessToken: String) = request(
        "calendar/subscription/regenerate", "POST", token = accessToken, decode = ::calendar,
    )

    override suspend fun disableCalendar(accessToken: String) = request(
        "calendar/subscription", "DELETE", token = accessToken, decode = ::calendar,
    )

    private fun calendar(body: JsonElement): CalendarSubscription {
        val json = body.asJsonObject
        val options = CalendarOptions(
            json.boolean("includeEvents"), json.boolean("includeReminders"),
            json.boolean("includeRenewals"),
        )
        if (!json.boolean("enabled")) {
            require(json.get("feedPath")?.isJsonNull == true)
            return CalendarSubscription(options, null)
        }
        val path = json.text("feedPath")
        require(Regex("/cal/[A-Za-z0-9_-]{43}\\.ics").matches(path))
        return CalendarSubscription(options, base.newBuilder().encodedPath(path).build().toString())
    }

    private suspend fun <T> request(
        path: String,
        method: String = "GET",
        status: Int = 200,
        json: JsonObject? = null,
        token: String? = null,
        query: Map<String, String> = emptyMap(),
        decode: (JsonElement) -> T,
    ): T = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(base.newBuilder().addPathSegments("v1/$path").apply {
                query.forEach { (key, value) -> addQueryParameter(key, value) }
            }.build())
            .header("Accept", "application/json")
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .method(method, if (method == "POST" || method == "PUT") OneShotBody(json) else null)
            .build()
        try {
            client.newCall(request).execute().use { response ->
                fun readBody(): JsonElement {
                    val maximum = if (path == "sync/pull") MAX_RESPONSE_BYTES * 4 else MAX_RESPONSE_BYTES
                    val body = response.body.source()
                    require(!body.request(maximum + 1))
                    return JsonParser.parseString(body.readUtf8())
                }
                if (path.startsWith("sync/") && response.code == 409) {
                    throw SyncRejected(readBody().asJsonObject)
                }
                if (response.code != status) {
                    throw CloudFailure(
                        problem(path, response.code),
                        response.header("Retry-After")?.toIntOrNull()?.coerceIn(1, 3600),
                    )
                }
                if (status == 204) return@use decode(com.google.gson.JsonNull.INSTANCE)
                decode(readBody())
            }
        } catch (_: InterruptedIOException) {
            throw CloudFailure(CloudProblem.TIMEOUT)
        } catch (_: IOException) {
            throw CloudFailure(CloudProblem.OFFLINE)
        } catch (_: JsonParseException) {
            throw CloudFailure(CloudProblem.SERVER)
        } catch (_: DateTimeParseException) {
            throw CloudFailure(CloudProblem.SERVER)
        } catch (_: IllegalStateException) {
            throw CloudFailure(CloudProblem.SERVER)
        } catch (_: IllegalArgumentException) {
            throw CloudFailure(CloudProblem.SERVER)
        }
    }

    private fun problem(path: String, status: Int) = when {
        status == 400 -> CloudProblem.INVALID_REQUEST
        status == 401 -> CloudProblem.UNAUTHORIZED
        status == 429 -> CloudProblem.RATE_LIMITED
        status == 404 && path == "auth/register" -> CloudProblem.REGISTRATION_CLOSED
        status == 404 && path.startsWith("devices/") -> CloudProblem.DEVICE_MISSING
        status == 409 && path == "auth/register" -> CloudProblem.REGISTRATION_FAILED
        else -> CloudProblem.SERVER
    }

    private fun credentials(email: String, password: String, name: String) = JsonObject().apply {
        addProperty("email", email)
        addProperty("password", password)
        addProperty("deviceName", name)
    }

    private fun tokens(body: JsonElement): CloudTokens {
        val json = body.asJsonObject
        val access = json.text("accessToken")
        val refresh = json.text("refreshToken")
        val seconds = json.primitive("expiresIn")?.takeIf { it.isNumber }
            ?.asString?.toIntOrNull()
        require(access.length in 1..4096 && access.matches(Regex("[A-Za-z0-9_.-]+")))
        require(refresh.matches(Regex("[A-Za-z0-9_-]{43}")))
        require(seconds != null && seconds in 1..3600)
        return CloudTokens(access, refresh, seconds, json.id("deviceId"))
    }

    private class OneShotBody(json: JsonObject?) : RequestBody() {
        private val payload = json?.toString()?.toByteArray(Charsets.UTF_8) ?: ByteArray(0)
        private val type = if (json == null) null else "application/json; charset=utf-8".toMediaType()

        override fun contentType(): MediaType? = type
        override fun contentLength(): Long = payload.size.toLong()
        override fun isOneShot(): Boolean = true
        override fun writeTo(sink: BufferedSink) { sink.write(payload) }
    }
}

internal fun canonicalId(value: String): String = UUID.fromString(value).toString().also {
    require(it == value)
}

internal fun JsonObject.text(name: String): String =
    requireNotNull(primitive(name)?.takeIf { it.isString }).asString

internal fun JsonObject.boolean(name: String): Boolean =
    requireNotNull(primitive(name)?.takeIf { it.isBoolean }).asBoolean

private fun JsonObject.primitive(name: String) = get(name)?.takeIf { it.isJsonPrimitive }?.asJsonPrimitive

private fun JsonObject.id(name: String): String = canonicalId(text(name))
