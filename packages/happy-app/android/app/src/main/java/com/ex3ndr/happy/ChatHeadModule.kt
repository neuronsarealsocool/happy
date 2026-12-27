package com.ex3ndr.happy

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.text.TextUtils
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class ChatHeadModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    override fun getName(): String = "HappyChatHeads"

    private var dialog: android.app.Dialog? = null

    // Some keyboards still show an extracted editor with NO_FULLSCREEN alone.
    @ReactMethod
    fun keepEditorInline(viewId: Int) {
        reactContext.runOnUiQueueThread {
            val editor = reactContext.currentActivity?.currentFocus as? android.widget.EditText
                ?: return@runOnUiQueueThread
            if (editor.id != viewId) return@runOnUiQueueThread
            val flags = android.view.inputmethod.EditorInfo.IME_FLAG_NO_EXTRACT_UI or
                android.view.inputmethod.EditorInfo.IME_FLAG_NO_FULLSCREEN
            if (editor.imeOptions and flags == flags) return@runOnUiQueueThread
            editor.imeOptions = editor.imeOptions or flags
            editor.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                ?.restartInput(editor)
        }
    }

    @ReactMethod
    fun openPreview(sessionId: String, target: String, promise: Promise) {
        reactContext.runOnUiQueueThread {
            dialog?.dismiss()
            val activity = reactContext.currentActivity
            if (activity == null || activity.isFinishing) {
                promise.resolve(null)
                return@runOnUiQueueThread
            }
            val window = android.app.Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar)
            val pane = ArtifactPane(activity, sessionId, target) { window.dismiss() }
            dialog = window
            window.setContentView(pane)
            window.setOnDismissListener {
                pane.dispose()
                if (dialog === window) dialog = null
                promise.resolve(null)
            }
            window.show()
        }
    }

    @ReactMethod
    fun closePreview() {
        reactContext.runOnUiQueueThread { dialog?.dismiss() }
    }

    @ReactMethod
    fun previewPart(token: String, data: String, total: Double, promise: Promise) {
        try {
            promise.resolve(ArtifactPane.pending[token]?.append(data, total.toLong()) ?: 0)
        } catch (e: Exception) {
            promise.reject("transfer", e)
        }
    }

    @ReactMethod
    fun finishPreview(token: String, mime: String, error: String) {
        reactContext.runOnUiQueueThread { ArtifactPane.pending.remove(token)?.finish(mime, error) }
    }

    @ReactMethod
    fun canDrawOverlays(promise: Promise) {
        promise.resolve(ChatHeadOverlayService.canDrawOverlays(reactContext))
    }

    @ReactMethod
    fun openOverlaySettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${reactContext.packageName}")
            )
        } else {
            Intent(Settings.ACTION_SETTINGS)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
    }

    @ReactMethod
    fun canReadNotifications(promise: Promise) {
        val enabledListeners = Settings.Secure.getString(
            reactContext.contentResolver,
            "enabled_notification_listeners"
        )
        val componentName = "${reactContext.packageName}/${HappyNotificationListenerService::class.java.name}"
        promise.resolve(!enabledListeners.isNullOrBlank() && enabledListeners.split(':').any {
            TextUtils.equals(it, componentName)
        })
    }

    @ReactMethod
    fun openNotificationListenerSettings() {
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
    }

    @ReactMethod
    fun showTestChatHead(title: String?, body: String?, sessionId: String?, avatarUri: String?) {
        ChatHeadOverlayService.start(reactContext, title, body, sessionId, avatarUri)
    }

    @ReactMethod
    fun cacheSession(sessionId: String, title: String?, avatarUri: String?, messagesJson: String?, isWorking: Boolean) {
        ChatHeadSessionCache.save(reactContext, sessionId, title, avatarUri, messagesJson, isWorking)
        ChatHeadOverlayService.refresh(reactContext, sessionId)
    }

    @ReactMethod
    fun consumePendingReplies(sessionId: String, promise: Promise) {
        promise.resolve(ChatHeadSessionCache.pendingReplies(reactContext, sessionId))
    }

    @ReactMethod
    fun acknowledgePendingReply(sessionId: String, replyId: String, promise: Promise) {
        ChatHeadSessionCache.acknowledgePendingReply(reactContext, sessionId, replyId)
        promise.resolve(null)
    }

    @ReactMethod
    fun consumePendingAttachments(sessionId: String, promise: Promise) {
        promise.resolve(ChatHeadSessionCache.pendingAttachments(reactContext, sessionId))
    }

    @ReactMethod
    fun acknowledgePendingAttachment(sessionId: String, attachmentId: String, promise: Promise) {
        ChatHeadSessionCache.acknowledgePendingAttachment(reactContext, sessionId, attachmentId)
        promise.resolve(null)
    }

    @ReactMethod
    fun getActiveSessionId(promise: Promise) {
        promise.resolve(ChatHeadOverlayService.activeSessionId())
    }

    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Int) = Unit

    companion object {
        const val EVENT_OPENED = "HappyChatHeadOpened"
        const val EVENT_REPLY_QUEUED = "HappyChatHeadReplyQueued"

        fun emit(context: android.content.Context, eventName: String, sessionId: String): Boolean {
            val reactApplication = context.applicationContext as? ReactApplication ?: return false
            val reactContext = reactApplication.reactHost?.currentReactContext ?: return false
            val payload = Arguments.createMap().apply { putString("sessionId", sessionId) }
            reactContext.emitDeviceEvent(eventName, payload)
            return true
        }
    }
}
