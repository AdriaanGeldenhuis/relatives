package za.co.relatives.app.diagnostics

import android.content.Context
import android.os.Build
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import za.co.relatives.app.BuildConfig
import za.co.relatives.app.network.ApiClient
import za.co.relatives.app.utils.PreferencesManager

/** Sends the reports [CrashReporter] collected to api/app/crash-report.php while signed in. */
class CrashReportWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    companion object {
        private const val WORK_NAME = "crash_reports"

        fun enqueue(context: Context) {
            val work = OneTimeWorkRequestBuilder<CrashReportWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.KEEP, work)
        }
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        val preferences = PreferencesManager(context)
        // Signed out: keep everything for a later start.
        val cookie = preferences.sessionToken?.takeIf(String::isNotBlank) ?: return Result.success()
        val files = CrashReporter.pendingFiles(context).takeLast(CrashReporter.MAX_REPORTS)
        val crashes = files.mapNotNull { file ->
            CrashReporter.readFile(file).also { if (it == null) file.delete() }?.let { file to it }
        }
        val times = crashes.mapNotNull { (_, report) -> runCatching { report.get("occurred_ms").asLong }.getOrNull() }
        val (system, newest) = CrashReporter.systemReports(context, times)
        // Oldest first: what does not fit waits for the next start, so nothing is skipped.
        val room = CrashReporter.MAX_REPORTS - crashes.size
        val included = system.take(room)
        val complete = system.size <= room
        val handled = if (complete) newest else included.lastOrNull()?.get("occurred_ms")?.asLong ?: 0L
        val reports = crashes.map { it.second } + included
        if (reports.isEmpty()) {
            CrashReporter.markChecked(context, newest)
            return Result.success()
        }
        val body = JsonObject().apply {
            addProperty("installation_id", preferences.deviceUuid)
            addProperty("app_version", BuildConfig.VERSION_NAME)
            addProperty("version_code", BuildConfig.VERSION_CODE)
            addProperty("sdk", Build.VERSION.SDK_INT)
            addProperty("device", "${Build.MANUFACTURER} ${Build.MODEL}".take(120))
            add("reports", JsonArray().apply { reports.forEach { add(it) } })
        }
        return try {
            val status = ApiClient(context).sendCrashReports(body, cookie)
            when {
                // Stored, or refused for good (invalid, too many today): either way these are done.
                status == 204 || (status in 400..499 && status != 401 && status != 404 && status != 408) -> {
                    crashes.forEach { (file, _) -> file.delete() }
                    CrashReporter.markChecked(context, handled, complete)
                    Result.success()
                }
                runAttemptCount < 3 && status != 401 && status != 404 -> Result.retry()
                else -> giveUp(context)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (runAttemptCount < 3) Result.retry() else giveUp(context)
        }
    }

    /** Keep the reports for a start an hour or more from now. */
    private fun giveUp(context: Context): Result {
        CrashReporter.deferUploads(context)
        return Result.success()
    }
}
