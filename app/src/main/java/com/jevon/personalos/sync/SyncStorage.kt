package com.jevon.personalos.sync

import androidx.room.Dao
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "sync_binding")
data class SyncBinding(
    @PrimaryKey val slot: Int = 1,
    val datasetId: String,
    val origin: String,
    val userId: String,
    val scannedCursor: Long = 0,
    val appliedCursor: Long = 0,
    val through: Long? = null,
    val lastSuccessAt: Long? = null,
    val problem: String? = null,
)

@Entity(tableName = "sync_initialization")
data class SyncInitialization(
    @PrimaryKey val slot: Int = 1,
    val id: String,
    val uploading: Boolean,
    val total: Int,
    val accepted: Long = 0,
    val targetCursor: Long = 0,
    val blocked: Boolean = false,
)

@Entity(tableName = "sync_initial_batches")
data class SyncInitialBatch(@PrimaryKey val position: Int, val body: String)

@Entity(tableName = "sync_outbox", indices = [Index(value = ["groupId"], unique = true)])
data class SyncOutboxGroup(
    @PrimaryKey(autoGenerate = true) val sequence: Long = 0,
    val groupId: String,
    val body: String,
    val effects: String,
    val attempted: Boolean = false,
    val ackCursor: Long? = null,
    val conflict: String? = null,
)

@Entity(
    tableName = "sync_outbox_refs",
    primaryKeys = ["sequence", "kind", "recordId"],
    indices = [Index(value = ["kind", "recordId", "sequence"])],
    foreignKeys = [ForeignKey(
        entity = SyncOutboxGroup::class,
        parentColumns = ["sequence"],
        childColumns = ["sequence"],
        onDelete = ForeignKey.CASCADE,
    )],
)
data class SyncOutboxRef(
    val sequence: Long,
    val kind: String,
    val recordId: String,
    val nextRevision: Long?,
    val deleted: Boolean,
    val writes: Boolean,
) {
    internal fun key() = SyncKey(SyncKind.parse(kind), recordId)
}

@Entity(tableName = "sync_revisions", primaryKeys = ["kind", "recordId"])
data class SyncRevision(val kind: String, val recordId: String, val revision: Long, val deleted: Boolean)

@Entity(tableName = "sync_inbox", indices = [Index("commitCursor")])
data class SyncInboxChange(
    @PrimaryKey val cursor: Long,
    val commitCursor: Long,
    val kind: String,
    val recordId: String,
    val revision: Long,
    val data: String?,
    val problem: String? = null,
) {
    internal fun record() = SyncRecord(
        SyncKey(SyncKind.parse(kind), recordId), data?.let(SyncWire::objectValue),
    )
}

@Dao
abstract class SyncStoreDao : SyncCaptureDao() {
    // The singleton can only be created by explicit linking.
    @Insert internal abstract suspend fun insertBinding(binding: SyncBinding)

    @Query("SELECT * FROM sync_initialization WHERE slot = 1")
    internal abstract suspend fun initialization(): SyncInitialization?

    @Insert internal abstract suspend fun insertInitialization(initialization: SyncInitialization)
    @Insert internal abstract suspend fun insertInitialBatches(batches: List<SyncInitialBatch>)

    @Query("SELECT * FROM sync_initial_batches ORDER BY position LIMIT 1")
    internal abstract suspend fun firstInitialBatch(): SyncInitialBatch?

    @Query("DELETE FROM sync_initial_batches WHERE position = :position")
    internal abstract suspend fun removeInitialBatch(position: Int)

    @Query("UPDATE sync_initialization SET accepted = :cursor WHERE slot = 1")
    internal abstract suspend fun acceptInitial(cursor: Long)

    @Query("UPDATE sync_initialization SET blocked = 1 WHERE slot = 1")
    internal abstract suspend fun blockInitialization()

    @Query("DELETE FROM sync_initialization WHERE slot = 1")
    internal abstract suspend fun completeInitialization()

    @Query("SELECT MAX(sequence) FROM sync_outbox")
    internal abstract fun observeOutboxSequence(): Flow<Long?>

    @Query("SELECT COUNT(*) FROM sync_outbox WHERE conflict IS NULL")
    internal abstract suspend fun pendingCount(): Int

    @Query("SELECT (SELECT COUNT(*) FROM sync_outbox WHERE conflict IS NOT NULL) + " +
        "(SELECT COUNT(DISTINCT commitCursor) FROM sync_inbox WHERE problem IS NOT NULL)")
    internal abstract suspend fun conflictCount(): Int

    @Query("SELECT * FROM sync_outbox WHERE conflict IS NOT NULL ORDER BY sequence")
    internal abstract suspend fun rejectedGroups(): List<SyncOutboxGroup>

    @Query("SELECT * FROM sync_outbox WHERE attempted = 1 AND ackCursor IS NULL AND conflict IS NULL ORDER BY sequence LIMIT 1")
    internal abstract suspend fun interruptedPush(): SyncOutboxGroup?

    @Query("""
        SELECT g.* FROM sync_outbox g
        WHERE g.ackCursor IS NULL AND g.conflict IS NULL AND NOT EXISTS (
            SELECT 1 FROM sync_outbox_refs mine
            JOIN sync_outbox_refs earlier
              ON earlier.kind = mine.kind AND earlier.recordId = mine.recordId
             AND earlier.sequence < g.sequence
             AND (mine.writes = 1 OR earlier.writes = 1)
            WHERE mine.sequence = g.sequence
        )
        ORDER BY g.sequence LIMIT 1
    """)
    internal abstract suspend fun nextPush(): SyncOutboxGroup?

    @Query("SELECT * FROM sync_outbox WHERE ackCursor = :commitCursor")
    internal abstract suspend fun acknowledgedGroup(commitCursor: Long): SyncOutboxGroup?

    @Query("SELECT * FROM sync_outbox_refs")
    internal abstract suspend fun outboxRefs(): List<SyncOutboxRef>

    @Query("SELECT * FROM sync_outbox_refs WHERE sequence = :sequence")
    internal abstract suspend fun refs(sequence: Long): List<SyncOutboxRef>

    @Query("UPDATE sync_outbox SET attempted = 1 WHERE sequence = :sequence AND conflict IS NULL AND ackCursor IS NULL")
    internal abstract suspend fun markAttempted(sequence: Long): Int

    @Query("UPDATE sync_outbox SET ackCursor = :cursor WHERE sequence = :sequence AND attempted = 1")
    internal abstract suspend fun acknowledge(sequence: Long, cursor: Long): Int

    @Query("UPDATE sync_outbox SET conflict = :details WHERE sequence = :sequence AND conflict IS NULL")
    internal abstract suspend fun reject(sequence: Long, details: String)

    @Query("DELETE FROM sync_outbox WHERE sequence = :sequence")
    internal abstract suspend fun removeGroup(sequence: Long)

    @Insert internal abstract suspend fun stage(changes: List<SyncInboxChange>)

    @Query("SELECT DISTINCT commitCursor FROM sync_inbox WHERE problem IS NULL AND commitCursor <= :scanned ORDER BY commitCursor")
    internal abstract suspend fun completeGroups(scanned: Long): List<Long>

    @Query("SELECT * FROM sync_inbox WHERE commitCursor = :commitCursor ORDER BY cursor")
    internal abstract suspend fun incomingGroup(commitCursor: Long): List<SyncInboxChange>

    @Query("SELECT * FROM sync_inbox WHERE problem IS NOT NULL AND commitCursor < :before")
    internal abstract suspend fun blockedBefore(before: Long): List<SyncInboxChange>

    @Query("SELECT MIN(cursor) FROM sync_inbox")
    internal abstract suspend fun firstStagedCursor(): Long?

    @Query("SELECT commitCursor FROM sync_inbox WHERE cursor = :cursor")
    internal abstract suspend fun stagedCommit(cursor: Long): Long?

    @Query("SELECT * FROM sync_outbox WHERE sequence = :sequence")
    internal abstract suspend fun outboxGroup(sequence: Long): SyncOutboxGroup?

    @Query("UPDATE sync_inbox SET problem = :problem WHERE commitCursor = :commitCursor")
    internal abstract suspend fun blockIncoming(commitCursor: Long, problem: String)

    @Query("DELETE FROM sync_inbox WHERE commitCursor = :commitCursor")
    internal abstract suspend fun removeIncoming(commitCursor: Long)

    @Upsert internal abstract suspend fun writeRevisions(revisions: List<SyncRevision>)

    @Query("UPDATE sync_binding SET scannedCursor = :cursor, through = :through WHERE slot = 1")
    internal abstract suspend fun scanned(cursor: Long, through: Long?)

    @Query("UPDATE sync_binding SET appliedCursor = :cursor WHERE slot = 1")
    internal abstract suspend fun applied(cursor: Long)

    @Query("UPDATE sync_binding SET problem = :problem WHERE slot = 1")
    internal abstract suspend fun setProblem(problem: String?)

    @Query("UPDATE sync_binding SET lastSuccessAt = :timestamp, problem = NULL WHERE slot = 1")
    internal abstract suspend fun successful(timestamp: Long)
}
