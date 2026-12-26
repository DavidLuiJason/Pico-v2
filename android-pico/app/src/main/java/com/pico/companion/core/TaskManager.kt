package com.pico.companion.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.UUID

data class PicoTask(
    val id: String,
    val label: String,
    val state: ExecutionLifecycleState,
    val startedAt: Long,
    val completedAt: Long? = null,
    val detail: String? = null
)

/**
 * Tracks active, completed, failed, and cancelled PICO tasks so users can
 * interrupt long operations cleanly and recover from interrupted work.
 */
class TaskManager {
    private val activeJobs = mutableMapOf<String, Job>()

    private val _tasks = MutableStateFlow<List<PicoTask>>(emptyList())
    val tasks: StateFlow<List<PicoTask>> = _tasks.asStateFlow()

    fun register(label: String, job: Job? = null): String {
        val id = UUID.randomUUID().toString()
        if (job != null) activeJobs[id] = job
        val entry = PicoTask(
            id = id,
            label = label,
            state = ExecutionLifecycleState.STARTED,
            startedAt = System.currentTimeMillis()
        )
        _tasks.value = (listOf(entry) + _tasks.value).take(50)
        return id
    }

    fun updateState(taskId: String, state: ExecutionLifecycleState, detail: String? = null) {
        if (state == ExecutionLifecycleState.COMPLETED || state == ExecutionLifecycleState.FAILED) {
            activeJobs.remove(taskId)
        }
        _tasks.value = _tasks.value.map { task ->
            if (task.id == taskId) {
                task.copy(
                    state = state,
                    completedAt = if (state == ExecutionLifecycleState.COMPLETED || state == ExecutionLifecycleState.FAILED) System.currentTimeMillis() else null,
                    detail = detail
                )
            } else {
                task
            }
        }
    }

    fun cancelTask(taskId: String): Boolean {
        val job = activeJobs.remove(taskId)
        if (job != null && job.isActive) {
            job.cancel(CancellationException("Cancelled by user"))
            updateState(taskId, ExecutionLifecycleState.FAILED, "Cancelled by user")
            return true
        }
        return false
    }

    fun cancelAll() {
        activeJobs.keys.toList().forEach { cancelTask(it) }
    }
}
