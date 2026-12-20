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
import za.co.relatives.app.BuildConfig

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
    private const val KEY_DEFERRED = "deferred_ms"
    private const val CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000L
    private const val RETRY_INTERVAL_MS = 60 * 60 * 1000L
    private const val FIRST_LOOK_BACK_MS = 14 * 24 * 60 * 60 * 1000L

    @Volatile private var installed = false

    /** Call first in Application.onCreate. Keeps the system's own handling after recording. */
    fun install(context: Context) {
        if (installed) return
        installed = true
        val app = context.applicationContext
        // Android 11+ keeps this with the exit record, so a crash can be put down to the version that had it.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                app.getSystemService(ActivityManager::class.java)
                    ?.setProcessStateSummary("${BuildConfig.VERSION_NAME}|${BuildConfig.VERSION_CODE}".toByteArray(Charsets.UTF_8))
            } catch (_: Exception) {
            }
        }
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

    /**
     * Send waiting crash reports, and look at the system's exit records every few hours. After an
     * upload the server would not take (signed out elsewhere, offline for good), wait an hour, so a
     * phone that starts the app often does not ask again at every start.
     */
    fun scheduleUpload(context: Context) {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val sinceDeferred = now - preferences.getLong(KEY_DEFERRED, 0L)
        if (sinceDeferred in 0 until RETRY_INTERVAL_MS) return
        val sinceCheck = now - preferences.getLong(KEY_LAST_CHECK, 0L)
        val due = pendingFiles(context).isNotEmpty() ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && (sinceCheck < 0 || sinceCheck >= CHECK_INTERVAL_MS))
        if (due) CrashReportWorker.enqueue(context)
    }

    /** The upload did not go through and will not soon: try again at a start an hour or more from now. */
    internal fun deferUploads(context: Context) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putLong(KEY_DEFERRED, System.currentTimeMillis()).apply()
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
            addProperty("app_version", BuildConfig.VERSION_NAME)
            addProperty("version_code", BuildConfig.VERSION_CODE)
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
        // Records from before this version was installed, and without the summary install() leaves, came from an older one.
        val updatedAt = try {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        } catch (_: Exception) {
            0L
        }
        var newest = seen
        val reports = exits.filter { it.timestamp > seen }.sortedBy { it.timestamp }.mapNotNull { exit ->
            newest = maxOf(newest, exit.timestamp)
            val version = exitVersion(exit)
            val kind = when (exit.reason) {
                ApplicationExitInfo.REASON_ANR -> "anr"
                ApplicationExitInfo.REASON_CRASH_NATIVE -> "native"
                ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "init"
                // A process that ran install() reported its own Java crash, with the stack trace, even if that
                // file has been sent and deleted since. Only crashes from before install(), or an older version, come from here.
                ApplicationExitInfo.REASON_CRASH ->
                    if (version != null || crashTimes.any { abs(it - exit.timestamp) < 10_000L }) null else "crash"
                else -> null
            } ?: return@mapNotNull null
            JsonObject().apply {
                addProperty("kind", kind)
                addProperty("occurred_ms", exit.timestamp)
                // importance 100 = on screen, 125 = foreground service, 400 = cached in the background.
                addProperty("description", "${exit.description.orEmpty()} (process ${exit.processName}, importance ${exit.importance})".trim().take(500))
                if (kind == "anr") readTrace(exit)?.let { addProperty("trace", it) }
                when {
                    version != null -> {
                        addProperty("app_version", version.first)
                        addProperty("version_code", version.second)
                    }
                    exit.timestamp < updatedAt -> {
                        addProperty("app_version", "older")
                        addProperty("version_code", 0)
                    }
                }
            }
        }
        return reports to newest
    }

    /** The version name and code install() left with the process, if it had the chance. */
    @RequiresApi(Build.VERSION_CODES.R)
    private fun exitVersion(exit: ApplicationExitInfo): Pair<String, Int>? = try {
        val parts = exit.processStateSummary?.toString(Charsets.UTF_8)?.split('|')
        val code = parts?.getOrNull(1)?.toIntOrNull()
        if (parts == null || code == null || parts[0].isBlank()) null else parts[0].take(32) to code
    } catch (_: Exception) {
        null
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

    /**
     * Remember that exit records up to [newest] were handled (0: none, keep the earlier mark). When
     * [complete] is false more are waiting, so the next start looks again rather than in a few hours.
     */
    internal fun markChecked(context: Context, newest: Long, complete: Boolean = true) {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val editor = preferences.edit()
        if (complete) editor.putLong(KEY_LAST_CHECK, System.currentTimeMillis()) else editor.remove(KEY_LAST_CHECK)
        if (newest > 0) editor.putLong(KEY_EXITS_SEEN, maxOf(newest, preferences.getLong(KEY_EXITS_SEEN, 0L)))
        editor.remove(KEY_DEFERRED).apply()
    }
}
