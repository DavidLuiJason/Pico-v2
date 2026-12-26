package com.pico.companion.memory

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "conversations")
data class ConversationEntity(
    @PrimaryKey val id: String,
    val title: String,
    val summary: String = "",
    val createdAt: Long,
    val updatedAt: Long
)

@Entity(
    tableName = "messages",
    indices = [Index(value = ["conversationId", "createdAt"])]
)
data class MessageEntity(
    @PrimaryKey val id: String,
    val conversationId: String,
    val role: String, // "user" | "assistant"
    val content: String,
    val source: String, // "local" | "external"
    val createdAt: Long,
    val attachmentsJson: String = "[]"
)

@Entity(
    tableName = "media_assets",
    indices = [Index(value = ["assetId"], unique = true)]
)
data class MediaAssetEntity(
    @PrimaryKey val assetId: String, // e.g., PICO_MEDIA_000001_ABC
    val uriReference: String,
    val mediaType: String,
    val description: String,
    val tags: String = "",
    val conversationId: String? = null,
    val createdAt: Long,
    val localPath: String = "",
    val displayName: String = "",
    val sizeBytes: Long = 0L,
    val summaryNote: String = "",
    val extractedText: String = ""
)

@Entity(
    tableName = "learning_concepts",
    indices = [Index(value = ["normalizedPhrase"], unique = true)]
)
data class LearningConceptEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val normalizedPhrase: String,
    val canonicalIntent: String,
    val extractedSlotsJson: String,
    val riskLevel: String,
    val observations: Int = 1,
    val confidence: Float = 0.4f,
    val promoted: Boolean = false,
    val updatedAt: Long
)

@Entity(tableName = "audit_logs")
data class AuditLogEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val timestamp: Long,
    val category: String,
    val riskLevel: String,
    val summary: String,
    val outcome: String
)

@Dao
interface ConversationDao {
    @Query("SELECT * FROM conversations ORDER BY updatedAt DESC")
    fun observeAll(): Flow<List<ConversationEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(conversation: ConversationEntity)

    @Query("UPDATE conversations SET title = :title, updatedAt = :updatedAt WHERE id = :id")
    suspend fun rename(id: String, title: String, updatedAt: Long)

    @Query("DELETE FROM conversations WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId ORDER BY createdAt ASC")
    fun observeMessages(conversationId: String): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId ORDER BY createdAt DESC LIMIT :limit")
    suspend fun getRecentMessages(conversationId: String, limit: Int): List<MessageEntity>

    @Query("SELECT attachmentsJson FROM messages WHERE attachmentsJson != '[]'")
    suspend fun getAllAttachmentsJson(): List<String>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMessage(message: MessageEntity)

    @Query("DELETE FROM messages WHERE conversationId = :conversationId")
    suspend fun deleteMessagesForConversation(conversationId: String)
}

@Dao
interface MediaAssetDao {
    @Query("SELECT * FROM media_assets ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<MediaAssetEntity>>

    @Query("SELECT * FROM media_assets WHERE assetId = :assetId LIMIT 1")
    suspend fun getById(assetId: String): MediaAssetEntity?

    @Query("SELECT COUNT(*) FROM media_assets")
    suspend fun count(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(asset: MediaAssetEntity)

    @Query("DELETE FROM media_assets WHERE assetId = :assetId")
    suspend fun delete(assetId: String)
}

@Dao
interface LearningDao {
    @Query("SELECT * FROM learning_concepts WHERE normalizedPhrase = :phrase LIMIT 1")
    suspend fun findByPhrase(phrase: String): LearningConceptEntity?

    @Query("SELECT * FROM learning_concepts WHERE promoted = 1 ORDER BY confidence DESC LIMIT 200")
    suspend fun getPromotedConcepts(): List<LearningConceptEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(concept: LearningConceptEntity)

    @Query("DELETE FROM learning_concepts WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM learning_concepts WHERE promoted = 0 AND updatedAt < :cutoffMillis")
    suspend fun pruneStaleCandidates(cutoffMillis: Long)
}

@Dao
interface AuditLogDao {
    @Query("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 200")
    fun observeRecent(): Flow<List<AuditLogEntity>>

    @Insert
    suspend fun insert(entry: AuditLogEntity)

    @Query("DELETE FROM audit_logs WHERE timestamp < :cutoffMillis")
    suspend fun pruneBefore(cutoffMillis: Long)
}

@Database(
    entities = [
        ConversationEntity::class,
        MessageEntity::class,
        MediaAssetEntity::class,
        LearningConceptEntity::class,
        AuditLogEntity::class
    ],
    version = 2,
    exportSchema = true
)
abstract class PicoDatabase : RoomDatabase() {
    abstract fun conversationDao(): ConversationDao
    abstract fun mediaAssetDao(): MediaAssetDao
    abstract fun learningDao(): LearningDao
    abstract fun auditLogDao(): AuditLogDao

    companion object {
        @Volatile
        private var instance: PicoDatabase? = null

        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE messages ADD COLUMN attachmentsJson TEXT NOT NULL DEFAULT '[]'")
                db.execSQL("ALTER TABLE media_assets ADD COLUMN localPath TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE media_assets ADD COLUMN displayName TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE media_assets ADD COLUMN sizeBytes INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE media_assets ADD COLUMN summaryNote TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE media_assets ADD COLUMN extractedText TEXT NOT NULL DEFAULT ''")
            }
        }

        fun getInstance(context: Context): PicoDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    PicoDatabase::class.java,
                    "pico_local.db"
                )
                    .addMigrations(MIGRATION_1_2)
                    .fallbackToDestructiveMigrationOnDowngrade()
                    .build()
                    .also { instance = it }
            }
        }
    }
}
