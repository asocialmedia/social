package expo.modules.messagenotifications

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Drawable
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.graphics.drawable.toBitmap
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef

private const val PREFIX = "asm.message."

class MessageNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MessageNotifications")

    AsyncFunction("clear") {
      val context = requireNotNull(appContext.reactContext)
      val manager = context.getSystemService(NotificationManager::class.java)
      for (notice in manager.activeNotifications) {
        if (notice.tag?.startsWith(PREFIX) == true) manager.cancel(notice.tag, notice.id)
      }
    }

    AsyncFunction("show") { id: String, channel: String, title: String, body: String, avatar: SharedRef<Drawable>?, update: Boolean ->
      val context = requireNotNull(appContext.reactContext)
      val manager = context.getSystemService(NotificationManager::class.java)
      val tag = PREFIX + id
      // A delayed download must never resurrect a dismissed notification.
      if (update && manager.activeNotifications.none { it.tag == tag }) return@AsyncFunction
      val icon = context.resources.getIdentifier("asm_notice_message", "drawable", context.packageName)
        .takeIf { it != 0 } ?: context.applicationInfo.icon
      val open = Intent(Intent.ACTION_VIEW, Uri.parse("asocialmedia://messages"))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      val tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val publicNotice = NotificationCompat.Builder(context, channel)
        .setSmallIcon(icon)
        .setContentTitle("Asocialmedia")
        .setContentText("You have a new message")
        .build()
      val notice = NotificationCompat.Builder(context, channel)
        .setCategory(Notification.CATEGORY_MESSAGE)
        .setSmallIcon(icon)
        .setContentIntent(tap)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setPublicVersion(publicNotice)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      avatar?.ref?.let { notice.setLargeIcon(it.toBitmap(160, 160)) }
      manager.notify(tag, 1, notice.build())
    }
  }
}
