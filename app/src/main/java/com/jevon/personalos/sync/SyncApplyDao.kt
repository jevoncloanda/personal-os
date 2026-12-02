package com.jevon.personalos.sync

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Update
import androidx.room.Upsert
import com.jevon.personalos.data.*
import com.jevon.personalos.library.validateLibrary

/** The remote path uses Room invalidation and foreign keys without calling local capture hooks. */
@Dao
abstract class SyncApplyDao {
    @Upsert protected abstract suspend fun account(value: AccountEntity)
    @Upsert protected abstract suspend fun category(value: CategoryEntity)
    @Upsert protected abstract suspend fun entry(value: EntryEntity)
    @Upsert protected abstract suspend fun budget(value: BudgetEntity)
    @Upsert protected abstract suspend fun subscription(value: SubscriptionEntity)
    @Insert protected abstract suspend fun insertPayment(value: SubscriptionPaymentEntity)
    @Update protected abstract suspend fun updatePayment(value: SubscriptionPaymentEntity): Int
    @Upsert protected abstract suspend fun event(value: EventEntity)
    @Upsert protected abstract suspend fun reminder(value: ReminderEntity)
    @Upsert protected abstract suspend fun completion(value: ReminderCompletionEntity)
    @Insert protected abstract suspend fun insertLibrary(value: LibraryItemEntity)
    @Update protected abstract suspend fun updateLibrary(value: LibraryItemEntity): Int

    @Query("SELECT coverPath FROM library_items WHERE id = :id")
    protected abstract suspend fun localCover(id: String): String?
    @Query("DELETE FROM alert_preferences WHERE reminderId = :id")
    protected abstract suspend fun clearReminderAlerts(id: String)
    @Query("DELETE FROM entries WHERE id = :id")
    protected abstract suspend fun deleteEntry(id: String)
    @Query("DELETE FROM budgets WHERE id = :id")
    protected abstract suspend fun deleteBudget(id: String)
    @Query("DELETE FROM subscription_payments WHERE id = :id")
    protected abstract suspend fun deletePayment(id: String)
    @Query("DELETE FROM events WHERE id = :id")
    protected abstract suspend fun deleteEvent(id: String)
    @Query("DELETE FROM reminders WHERE id = :id")
    protected abstract suspend fun deleteReminder(id: String)
    @Query("DELETE FROM reminder_completions WHERE reminderId = :id AND revision = :revision AND occurrenceEpochDay = :day")
    protected abstract suspend fun deleteCompletion(id: String, revision: Long, day: Long)
    @Query("DELETE FROM library_items WHERE id = :id")
    protected abstract suspend fun deleteLibrary(id: String)

    internal suspend fun apply(record: SyncRecord) {
        if (record.data == null) {
            val key = record.key
            when (key.kind) {
                SyncKind.ENTRY -> deleteEntry(key.id)
                SyncKind.BUDGET -> deleteBudget(key.id)
                SyncKind.PAYMENT -> deletePayment(key.id)
                SyncKind.EVENT -> deleteEvent(key.id)
                SyncKind.REMINDER -> deleteReminder(key.id)
                SyncKind.COMPLETION -> {
                    val (id, revision, day) = key.completionIdentity()
                    deleteCompletion(id, revision, day)
                }
                SyncKind.LIBRARY -> deleteLibrary(key.id)
                else -> throw IllegalArgumentException("Unsupported sync deletion")
            }
            return
        }
        when (val value = SyncWire.decode(record)) {
            is AccountEntity -> account(value)
            is CategoryEntity -> category(value)
            is EntryEntity -> entry(value)
            is BudgetEntity -> budget(value)
            is SubscriptionEntity -> subscription(value)
            is SubscriptionPaymentEntity -> {
                // Room upsert can swallow a secondary unique-key conflict when the ID is absent.
                if (updatePayment(value) == 0) insertPayment(value)
            }
            is EventEntity -> event(value)
            is ReminderEntity -> {
                reminder(value)
                if (value.dueAtMillis == null) clearReminderAlerts(value.id)
            }
            is ReminderCompletionEntity -> completion(value)
            is LibraryItemEntity -> {
                val saved = value.copy(coverPath = localCover(value.id))
                validateLibrary(saved)
                if (updateLibrary(saved) == 0) insertLibrary(saved)
            }
            else -> error("Unsupported sync record")
        }
    }
}
