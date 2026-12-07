package za.co.relatives.app.diagnostics

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import androidx.annotation.RequiresApi
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import kotlin.math.abs
import kotlin.system.exitProcess

/**
 * Records why the app died, so the cause reaches the server (api/app/crash-report.php) the next
 * time it runs: Java crashes with their stack trace, caught here, and on Android 11+ the ANRs,
 * native crashes and start-up failures the system recorded. Only the app and Android versions,
 * the phone model and the error itself are sent.
 */
object CrashReporter {
    private const val DIRECTORY = "crash-reports"
    private const val MAX_FILES = 10
    internal const val MAX_REPORTS = 10
    private const val MAX_TRACE_CHARS = 30_000
    private const val PREFERENCES = "crash_reporter"
    private const val KEY_EXITS_SEEN = "exits_seen_ms"
    private const val KEY_LAST_CHECK = "last_check_ms"
    private const val CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L
    private const val FIRST_LOOK_BACK_MS = 14 * 24 * 60 * 60 * 1000L

    @Volatile private var installed = false

    /** Call first in Application.onCreate. Keeps the system's own handling after recording. */
    fun install(context: Context) {
        if (installed) return
        installed = true
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                record(app, thread, error)
            } catch (_: Throwable) {
                // Never let reporting hide the original crash.
            }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                Process.killProcess(Process.myPid())
                exitProcess(10)
            }
        }
    }

    /** Send waiting crash reports, and look at the system's exit records every few hours. */
    fun scheduleUpload(context: Context) {
        val last = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getLong(KEY_LAST_CHECK, 0L)
        val elapsed = System.currentTimeMillis() - last
        val due = pendingFiles(context).isNotEmpty() ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && (elapsed < 0 || elapsed >= CHECK_INTERVAL_MS))
        if (due) CrashReportWorker.enqueue(context)
    }

    private fun record(context: Context, thread: Thread, error: Throwable) {
        val directory = File(context.filesDir, DIRECTORY).apply { mkdirs() }
        val existing = pendingFiles(context)
        if (existing.size >= MAX_FILES) existing.take(existing.size - MAX_FILES + 1).forEach { it.delete() }
        val now = System.currentTimeMillis()
        val trace = StringWriter().also { error.printStackTrace(PrintWriter(it)) }.toString()
        val report = JsonObject().apply {
            addProperty("kind", "crash")
            addProperty("occurred_ms", now)
            addProperty("description", "[${thread.name}] $error".take(500))
            addProperty("trace", trace.take(MAX_TRACE_CHARS))
        }
        File(directory, "$now-${Process.myPid()}.json").writeText(report.toString())
    }

    /** Recorded crashes waiting to be sent, oldest first (file names start with the time). */
    internal fun pendingFiles(context: Context): List<File> =
        File(context.filesDir, DIRECTORY).listFiles { file -> file.name.endsWith(".json") }
            ?.sortedBy { it.name } ?: emptyList()

    internal fun readFile(file: File): JsonObject? = try {
        JsonParser.parseString(file.readText()).asJsonObject
    } catch (_: Exception) {
        null
    }

    /**
     * The system's exit records newer than the last ones sent, oldest first, and the newest time
     * looked at. A Java crash already recorded by [install] (within 10 seconds) is not repeated.
     */
    internal fun systemReports(context: Context, crashTimes: List<Long>): Pair<List<JsonObject>, Long> {
        val now = System.currentTimeMillis()
        val seen = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getLong(KEY_EXITS_SEEN, now - FIRST_LOOK_BACK_MS)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList<JsonObject>() to seen
        return exitReports(context, seen, crashTimes)
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun exitReports(context: Context, seen: Long, crashTimes: List<Long>): Pair<List<JsonObject>, Long> {
        val manager = context.getSystemService(ActivityManager::class.java) ?: return emptyList<JsonObject>() to seen
        val exits = try {
            manager.getHistoricalProcessExitReasons(context.packageName, 0, 32)
        } catch (_: Exception) {
            return emptyList<JsonObject>() to seen
        }
        var newest = seen
        val reports = exits.filter { it.timestamp > seen }.sortedBy { it.timestamp }.mapNotNull { exit ->
            newest = maxOf(newest, exit.timestamp)
            val kind = when (exit.reason) {
                ApplicationExitInfo.REASON_ANR -> "anr"
                ApplicationExitInfo.REASON_CRASH_NATIVE -> "native"
                ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "init"
                ApplicationExitInfo.REASON_CRASH ->
                    if (crashTimes.any { abs(it - exit.timestamp) < 10_000L }) null else "crash"
                else -> null
            } ?: return@mapNotNull null
            JsonObject().apply {
                addProperty("kind", kind)
                addProperty("occurred_ms", exit.timestamp)
                // importance 100 = on screen, 125 = foreground service, 400 = cached in the background.
                addProperty("description", "${exit.description.orEmpty()} (process ${exit.processName}, importance ${exit.importance})".trim().take(500))
                if (kind == "anr") readTrace(exit)?.let { addProperty("trace", it) }
            }
        }
        return reports to newest
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun readTrace(exit: ApplicationExitInfo): String? = try {
        exit.traceInputStream?.use { stream ->
            val buffer = ByteArray(MAX_TRACE_CHARS)
            var total = 0
            while (total < buffer.size) {
                val read = stream.read(buffer, total, buffer.size - total)
                if (read < 0) break
                total += read
            }
            String(buffer, 0, total, Charsets.UTF_8)
        }
    } catch (_: Exception) {
        null
    }

    /** Remember that exit records up to [newest] were handled and when the last look was. */
    internal fun markChecked(context: Context, newest: Long) {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        preferences.edit()
            .putLong(KEY_LAST_CHECK, System.currentTimeMillis())
            .putLong(KEY_EXITS_SEEN, maxOf(newest, preferences.getLong(KEY_EXITS_SEEN, 0L)))
            .apply()
    }
}
