package com.jevon.personalos.sync

import com.jevon.personalos.data.EntryEntity
import com.jevon.personalos.data.EntryKind
import com.jevon.personalos.data.LibraryItemEntity
import com.jevon.personalos.data.LibraryKind
import com.jevon.personalos.data.LibraryStatus
import com.jevon.personalos.data.ReminderCompletionEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class SyncWireTest {
    @Test
    fun minorUnitsAndCompletionIdentityRoundTripAndArtworkStaysLocal() {
        val expense = EntryEntity("entry", EntryKind.EXPENSE, 9_007_199_254_740_993, "IDR", 20484, "cash")
        val wire = SyncWire.encode(expense)
        assertEquals("9007199254740993", wire.data?.get("amountMinor")?.asString)
        assertEquals(expense, SyncWire.decode(wire))

        val completion = ReminderCompletionEntity("reminder.ä", 2, 20484, 1_769_731_200_000)
        val history = SyncWire.encode(completion)
        assertEquals(Triple(completion.reminderId, 2L, 20484L), history.key.completionIdentity())
        assertEquals(completion, SyncWire.decode(history))

        val library = LibraryItemEntity(
            "book", "A book", LibraryKind.BOOK, LibraryStatus.ACTIVE, updatedAtMillis = 1,
            coverPath = "local.jpg", progress = 8, total = 12,
        )
        val metadata = SyncWire.encode(library)
        assertFalse(requireNotNull(metadata.data).has("coverPath"))
        assertEquals(library.copy(coverPath = null), SyncWire.decode(metadata))
    }
}
