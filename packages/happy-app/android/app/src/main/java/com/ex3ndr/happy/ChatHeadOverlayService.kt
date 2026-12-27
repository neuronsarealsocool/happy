package com.ex3ndr.happy

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Service
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.text.util.Linkify
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.ViewGroup
import android.view.WindowManager
import android.view.animation.OvershootInterpolator
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.app.NotificationCompat
import kotlin.math.hypot
import kotlin.math.roundToInt

class ChatHeadOverlayService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private var overlayView: View? = null
    private var params: WindowManager.LayoutParams? = null
    private var preview: ArtifactPane? = null
    private var previewFrame: FrameLayout? = null
    private var pendingFloatTarget: String? = null

    private fun closeArtifact() {
        pendingFloatTarget = null
        preview?.let {
            previewFrame?.removeView(it)
            it.dispose()
        }
        preview = null
    }

    private fun showArtifact(target: String) {
        val frame = previewFrame ?: return
        closeArtifact()
        overlayView?.findFocus()?.clearFocus()
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager)
            .hideSoftInputFromWindow(frame.windowToken, 0)
        preview = ArtifactPane(this, currentSessionId, target) { closeArtifact() }
        preview?.translationZ = dp(10).toFloat()
        frame.addView(preview, FrameLayout.LayoutParams(-1, -1))
    }

    private var isExpanded = true
    private var currentSessionId = ""
    private var currentNotificationFingerprint = ""
    private var currentUnreadCount = 0
    private var currentTranscriptScrollY = 0
    private var currentTranscriptAtBottom = true
    private val pendingReplies = mutableMapOf<String, MutableList<ChatHeadMessage>>()
    private var messagesColumnView: LinearLayout? = null
    private var messagesScrollView: ScrollView? = null
    private var scrollToBottomView: View? = null
    private var unreadBadgeView: TextView? = null
    private var workingStatusRow: LinearLayout? = null
    private var workingStatusDot: View? = null
    private var workingStatusText: TextView? = null
    private var workingAnimator: AnimatorSet? = null
    private var localWorkingStartedAt = 0L
    private var wasWorking = false
    private var minimizeOverlayAction: (() -> Unit)? = null
    private var dismissTargetView: View? = null
    private var dismissTargetParams: WindowManager.LayoutParams? = null
    private var homeReceiverRegistered = false

    private val homeKeyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_CLOSE_SYSTEM_DIALOGS &&
                intent.getStringExtra(SYSTEM_DIALOG_REASON) == SYSTEM_DIALOG_REASON_HOME_KEY
            ) {
                minimizeExpandedOverlay()
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        ContextCompat.registerReceiver(
            this,
            homeKeyReceiver,
            IntentFilter(Intent.ACTION_CLOSE_SYSTEM_DIALOGS),
            ContextCompat.RECEIVER_EXPORTED
        )
        homeReceiverRegistered = true
        startAsForegroundService()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISMISS) {
            dismiss()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_REFRESH) {
            refreshVisibleSession(intent.getStringExtra(EXTRA_SESSION_ID).orEmpty())
            return START_NOT_STICKY
        }
        if (intent?.action == "float-preview") {
            val id = intent.getStringExtra("conversation") ?: return START_NOT_STICKY
            val cached = ChatHeadSessionCache.load(this, id)
            currentUnreadCount = 0
            show(cached?.title ?: "Agentic Messenger", id, cached?.avatarUri.orEmpty(),
                cached?.messages.orEmpty(), cached?.isWorking == true, autoScrollToBottom = true)
            pendingFloatTarget = intent.getStringExtra("previewTarget")
            emitSessionEvent(ChatHeadModule.EVENT_OPENED, id)
            ChatHeadReplyService.start(this, id, refresh = true)
            return START_NOT_STICKY
        }
        val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "Agentic Messenger" }
        val body = intent?.getStringExtra(EXTRA_BODY).orEmpty().ifBlank { "New message" }
        val notificationFingerprint = notificationFingerprint(title, body)
        if (isDismissedNotification(this, notificationFingerprint)) {
            dismiss()
            return START_NOT_STICKY
        }
        val isDistinctNotification = notificationFingerprint != currentNotificationFingerprint
        val suppliedNotificationCount = intent?.getIntExtra(EXTRA_NOTIFICATION_COUNT, 0) ?: 0
        val requestedSessionId = intent?.getStringExtra(EXTRA_SESSION_ID).orEmpty()
        val avatarUri = intent?.getStringExtra(EXTRA_AVATAR_URI).orEmpty()
        val cached = ChatHeadSessionCache.load(this, requestedSessionId)
            ?: ChatHeadSessionCache.findByNotification(this, title, body)
            ?: ChatHeadSessionCache.load(this, currentSessionId)
            ?: ChatHeadSessionCache.mostRecent(this)
        val displayTitle = cached?.title?.takeIf { it.isNotBlank() } ?: title
        val displayAvatarUri = cached?.avatarUri?.takeIf { it.isNotBlank() } ?: avatarUri
        val displaySessionId = cached?.sessionId?.takeIf { it.isNotBlank() } ?: requestedSessionId
        if (displaySessionId.isNotBlank()) {
            ChatHeadReplyService.start(this, displaySessionId, refresh = true)
        }
        if (isDistinctNotification && displaySessionId.isNotBlank()) {
            ChatHeadSessionCache.appendIncomingNotification(this, displaySessionId, body)
        }
        val latestCached = ChatHeadSessionCache.load(this, displaySessionId) ?: cached
        val displayMessages = latestCached?.messages?.takeIf { it.isNotEmpty() }
            ?: listOf(ChatHeadMessage(body, outgoing = false))
        val replacingVisibleConversation = overlayView != null && displaySessionId == currentSessionId
        if (replacingVisibleConversation) {
            if (!isExpanded && isDistinctNotification) {
                currentUnreadCount = if (suppliedNotificationCount > 0) {
                    suppliedNotificationCount
                } else {
                    currentUnreadCount + 1
                }
                updateUnreadBadge()
            }
            currentNotificationFingerprint = notificationFingerprint
            refreshVisibleSession(displaySessionId)
            emitSessionEvent(ChatHeadModule.EVENT_OPENED, displaySessionId)
            return START_NOT_STICKY
        }
        currentTranscriptScrollY = 0
        currentTranscriptAtBottom = true
        currentNotificationFingerprint = notificationFingerprint
        currentUnreadCount = suppliedNotificationCount.takeIf { it > 0 } ?: 1
        show(
            displayTitle,
            displaySessionId,
            displayAvatarUri,
            displayMessages,
            latestCached?.isWorking == true,
            autoScrollToBottom = true
        )
        emitSessionEvent(ChatHeadModule.EVENT_OPENED, displaySessionId)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        removeOverlay()
        if (homeReceiverRegistered) {
            runCatching { unregisterReceiver(homeKeyReceiver) }
            homeReceiverRegistered = false
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun show(
        title: String,
        sessionId: String,
        avatarUri: String,
        messages: List<ChatHeadMessage>,
        isWorking: Boolean,
        autoScrollToBottom: Boolean,
        restoreScrollY: Int = 0
    ) {
        if (!canDrawOverlays(this)) {
            Log.w(TAG, "Cannot show chat head: overlay permission is not granted")
            return
        }
        removeOverlay()
        isExpanded = false

        val view = buildOverlay(
            title,
            sessionId,
            avatarUri,
            messagesForDisplay(sessionId, messages),
            isWorking,
            autoScrollToBottom,
            restoreScrollY
        )
        currentSessionId = sessionId
        visibleSessionId = sessionId
        currentTranscriptAtBottom = autoScrollToBottom
        val bubbleSize = dp(MINIMIZED_BUBBLE_SIZE_DP)
        val bubbleMargin = dp(MINIMIZED_BUBBLE_MARGIN_DP)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val layoutParams = WindowManager.LayoutParams(
            bubbleSize,
            bubbleSize,
            type,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            android.graphics.PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = resources.displayMetrics.widthPixels - bubbleSize - bubbleMargin
            y = dp(28)
            softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        }

        overlayView = view
        params = layoutParams
        try {
            windowManager.addView(view, layoutParams)
            Log.d(TAG, "Chat head view added")
        } catch (error: Exception) {
            Log.e(TAG, "Failed to add chat head view", error)
            overlayView = null
            params = null
            return
        }

        view.alpha = 0f
        view.translationY = -dp(32).toFloat()
        view.scaleX = 0.92f
        view.scaleY = 0.92f
        view.animate()
            .alpha(1f)
            .translationY(0f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(320)
            .setInterpolator(OvershootInterpolator(0.8f))
            .start()
    }

    private fun buildOverlay(
        title: String,
        sessionId: String,
        avatarUri: String,
        messages: List<ChatHeadMessage>,
        isWorking: Boolean,
        autoScrollToBottom: Boolean,
        restoreScrollY: Int
    ): View {
        val root = object : LinearLayout(this) {
            override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                if (event.keyCode == KeyEvent.KEYCODE_BACK && isExpanded) {
                    if (event.action == KeyEvent.ACTION_UP) {
                        if (preview != null) closeArtifact() else minimizeExpandedOverlay()
                    }
                    return true
                }
                return super.dispatchKeyEvent(event)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }

        val bubble = FrameLayout(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            elevation = dp(12).toFloat()
            clipChildren = false
            clipToPadding = false
        }
        root.addView(bubble, LinearLayout.LayoutParams(
            dp(MINIMIZED_BUBBLE_SIZE_DP),
            dp(MINIMIZED_BUBBLE_SIZE_DP)
        ))

        val avatar = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            setImageResource(R.mipmap.ic_launcher_round)
            setAvatarImage(this, avatarUri)
            outlineProvider = circleOutlineProvider(dp(MINIMIZED_AVATAR_SIZE_DP))
            clipToOutline = true
        }
        bubble.addView(avatar, FrameLayout.LayoutParams(
            dp(MINIMIZED_AVATAR_SIZE_DP),
            dp(MINIMIZED_AVATAR_SIZE_DP),
            Gravity.BOTTOM or Gravity.END
        ))

        val badge = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 14f
            gravity = Gravity.CENTER
            typeface = Typeface.DEFAULT_BOLD
            background = circleDrawable(Color.rgb(255, 45, 85))
        }
        unreadBadgeView = badge
        updateUnreadBadge()
        bubble.addView(badge, FrameLayout.LayoutParams(
            dp(MINIMIZED_BADGE_SIZE_DP),
            dp(MINIMIZED_BADGE_SIZE_DP),
            Gravity.TOP or Gravity.START
        ))

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedDrawable(Color.WHITE, dp(24).toFloat())
            elevation = dp(18).toFloat()
            setPadding(dp(18), dp(16), dp(18), dp(14))
            visibility = View.GONE
        }
        val cardParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        cardParams.topMargin = dp(14)
        root.addView(card, cardParams)

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        card.addView(header, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val smallAvatar = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            setImageResource(R.mipmap.ic_launcher_round)
            outlineProvider = circleOutlineProvider(dp(52))
            clipToOutline = true
            setAvatarImage(this, avatarUri)
        }
        header.addView(smallAvatar, LinearLayout.LayoutParams(dp(52), dp(52)))

        val titleColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), 0, 0, 0)
        }
        header.addView(titleColumn, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

        titleColumn.addView(TextView(this).apply {
            text = title
            setTextColor(Color.BLACK)
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
        })
        titleColumn.addView(TextView(this).apply {
            text = "Active now"
            setTextColor(Color.rgb(120, 120, 128))
            textSize = 15f
            maxLines = 1
        })

        val openButton = iconButton("Open") { openHappy(sessionId) }
        header.addView(openButton, LinearLayout.LayoutParams(dp(46), dp(46)))

        val closeButton = iconButton("X") { dismiss(markCurrentNotificationDismissed = true) }
        header.addView(closeButton, LinearLayout.LayoutParams(dp(46), dp(46)))

        val messagesColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val messagesScroll = ScrollView(this).apply {
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            setPadding(0, dp(8), 0, 0)
        }
        val messagesHeight = (resources.displayMetrics.heightPixels * 0.54f)
            .roundToInt()
            .coerceAtLeast(dp(180))
            .coerceAtMost(dp(420))
        val focusedMessagesHeight = (resources.displayMetrics.heightPixels * 0.16f)
            .roundToInt()
            .coerceAtLeast(dp(120))
            .coerceAtMost(dp(180))
        val transcriptFrame = FrameLayout(this)
        previewFrame = transcriptFrame
        card.addView(transcriptFrame, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, messagesHeight))
        transcriptFrame.addView(messagesScroll, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        messagesScroll.addView(messagesColumn, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        messagesColumnView = messagesColumn
        messagesScrollView = messagesScroll

        val scrollToBottomButton = TextView(this).apply {
            text = "\u2193"
            contentDescription = "Scroll conversation to bottom"
            setTextColor(Color.WHITE)
            textSize = 24f
            gravity = Gravity.CENTER
            elevation = dp(8).toFloat()
            background = circleDrawable(ContextCompat.getColor(context, android.R.color.holo_blue_light))
            visibility = View.GONE
            setOnClickListener {
                currentTranscriptAtBottom = true
                messagesScroll.post { messagesScroll.fullScroll(View.FOCUS_DOWN) }
            }
        }
        val scrollButtonParams = FrameLayout.LayoutParams(dp(48), dp(48), Gravity.END or Gravity.BOTTOM).apply {
            setMargins(0, 0, dp(10), dp(10))
        }
        transcriptFrame.addView(scrollToBottomButton, scrollButtonParams)
        scrollToBottomView = scrollToBottomButton

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            messagesScroll.setOnScrollChangeListener { scrollView, _, scrollY, _, _ ->
                currentTranscriptScrollY = scrollY
                val contentHeight = messagesScroll.getChildAt(0)?.height ?: 0
                currentTranscriptAtBottom = contentHeight - scrollView.height - scrollY <= dp(32)
                scrollToBottomButton.visibility = if (currentTranscriptAtBottom) View.GONE else View.VISIBLE
            }
        }
        messages.forEach { message ->
            appendMessageBubble(messagesColumn, message, sessionId)
        }
        messagesScroll.post {
            if (autoScrollToBottom) {
                messagesScroll.fullScroll(View.FOCUS_DOWN)
            } else {
                messagesScroll.scrollTo(0, restoreScrollY)
            }
        }

        val statusRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setPadding(dp(8), dp(7), 0, 0)
        }
        val statusDot = View(this).apply {
            background = circleDrawable(Color.rgb(10, 132, 255))
            contentDescription = "Working on your message"
        }
        statusRow.addView(statusDot, LinearLayout.LayoutParams(dp(7), dp(7)))
        val statusText = TextView(this).apply {
            setTextColor(Color.rgb(0, 122, 255))
            textSize = 14f
            maxLines = 1
        }
        statusRow.addView(statusText, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            leftMargin = dp(7)
        })
        workingStatusRow = statusRow
        workingStatusDot = statusDot
        workingStatusText = statusText
        card.addView(statusRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        updateWorkingStatus(isWorking)

        val inputRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        card.addView(inputRow, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val attachButton = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_add)
            contentDescription = "Attach file"
            background = circleDrawable(Color.rgb(239, 240, 244))
            setColorFilter(ContextCompat.getColor(context, android.R.color.holo_blue_light))
            setPadding(dp(11), dp(11), dp(11), dp(11))
            setOnClickListener { ChatHeadFilePickerActivity.open(context, sessionId) }
        }
        inputRow.addView(attachButton, LinearLayout.LayoutParams(dp(44), dp(44)).apply {
            rightMargin = dp(8)
        })

        val replyInput = object : EditText(this) {
            override fun onKeyPreIme(keyCode: Int, event: KeyEvent): Boolean {
                if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                    minimizeExpandedOverlay()
                    return true
                }
                if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_DOWN) {
                    return true
                }
                return super.onKeyPreIme(keyCode, event)
            }
        }.apply {
            hint = "Aa"
            textSize = 16f
            setTextColor(Color.BLACK)
            setHintTextColor(Color.rgb(142, 142, 147))
            minHeight = dp(44)
            maxLines = 1
            background = roundedDrawable(Color.rgb(239, 240, 244), dp(22).toFloat())
            setPadding(dp(16), 0, dp(16), 0)
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or
                InputType.TYPE_TEXT_VARIATION_LONG_MESSAGE or
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or
                InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
            imeOptions = EditorInfo.IME_ACTION_SEND or EditorInfo.IME_FLAG_NO_EXTRACT_UI
        }
        inputRow.addView(replyInput, LinearLayout.LayoutParams(0, dp(46), 1f))

        val sendReply = {
            val reply = replyInput.text?.toString()?.trim().orEmpty()
            if (reply.isNotEmpty()) {
                val nonce = System.currentTimeMillis().toString()
                appendMessageBubble(messagesColumn, ChatHeadMessage(reply, outgoing = true), sessionId)
                if (sessionId.isNotBlank()) {
                    localWorkingStartedAt = System.currentTimeMillis()
                    ChatHeadSessionCache.setWorking(this, sessionId, true)
                    updateWorkingStatus(true)
                    handler.postDelayed({ refreshVisibleSession(sessionId) }, LOCAL_WORKING_GRACE_MS)
                    pendingReplies.getOrPut(sessionId) { mutableListOf() }
                        .add(ChatHeadMessage(reply, outgoing = true))
                    ChatHeadSessionCache.enqueuePendingReply(this, sessionId, reply, nonce)
                }
                currentTranscriptScrollY = Int.MAX_VALUE
                currentTranscriptAtBottom = true
                messagesScroll.post { messagesScroll.fullScroll(View.FOCUS_DOWN) }
                replyInput.text?.clear()
                if (sessionId.isNotBlank()) {
                    notifyPendingReply(sessionId)
                }
            }
        }
        replyInput.setOnEditorActionListener { _, actionId, event ->
            val isEnter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_UP
            if (actionId == EditorInfo.IME_ACTION_SEND || isEnter) {
                sendReply()
                true
            } else {
                false
            }
        }

        val sendButton = TextView(this).apply {
            text = "Send"
            setTextColor(Color.WHITE)
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = roundedDrawable(ContextCompat.getColor(context, android.R.color.holo_blue_light), dp(22).toFloat())
            setOnClickListener { sendReply() }
        }
        val sendParams = LinearLayout.LayoutParams(dp(74), dp(44))
        sendParams.leftMargin = dp(8)
        inputRow.addView(sendButton, sendParams)

        val openComposer = TextView(this).apply {
            text = "Open full conversation"
            setTextColor(ContextCompat.getColor(context, android.R.color.holo_blue_light))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, 0)
            setOnClickListener {
                val draft = replyInput.text?.toString()?.trim().orEmpty()
                openHappy(sessionId, draft, false)
            }
        }
        card.addView(openComposer, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        minimizeOverlayAction = {
            if (isExpanded) {
                closeArtifact()
                isExpanded = false
                card.visibility = View.GONE
                replyInput.clearFocus()
                (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                    .hideSoftInputFromWindow(replyInput.windowToken, 0)
                val overlay = overlayView
                val layout = params
                if (overlay != null && layout != null) {
                    layout.flags = layout.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    val bubbleSize = dp(MINIMIZED_BUBBLE_SIZE_DP)
                    layout.width = bubbleSize
                    layout.height = bubbleSize
                    layout.gravity = Gravity.TOP or Gravity.START
                    layout.x = resources.displayMetrics.widthPixels - bubbleSize - dp(MINIMIZED_BUBBLE_MARGIN_DP)
                    layout.y = dp(28)
                    runCatching { windowManager.updateViewLayout(overlay, layout) }
                }
            }
        }

        installDrag(bubble, dismissibleWhenMinimized = true)
        installDrag(header, dismissibleWhenMinimized = false)
        bubble.setOnClickListener {
            if (isExpanded) {
                minimizeExpandedOverlay()
                return@setOnClickListener
            }
            isExpanded = true
            card.visibility = View.VISIBLE
            // Only the explicit Float action carries a preview into the first expansion.
            pendingFloatTarget?.let { showArtifact(it) }
            runCatching { ChatHeadReplyService.start(this, sessionId, refresh = true) }
            val overlay = overlayView
            val layout = params
            if (overlay != null && layout != null) {
                val shouldScrollToBottom = currentUnreadCount > 0 || currentTranscriptAtBottom
                currentUnreadCount = 0
                updateUnreadBadge()
                layout.flags = layout.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
                layout.width = (resources.displayMetrics.widthPixels * 0.92f).roundToInt()
                layout.height = WindowManager.LayoutParams.WRAP_CONTENT
                layout.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                layout.x = 0
                if (shouldScrollToBottom) {
                    currentTranscriptAtBottom = true
                    currentTranscriptScrollY = Int.MAX_VALUE
                    handler.postDelayed({
                        messagesScroll.fullScroll(View.FOCUS_DOWN)
                        scrollToBottomButton.visibility = View.GONE
                    }, 200)
                }
                layout.y = dp(28)
                runCatching { windowManager.updateViewLayout(overlay, layout) }
            }
        }
        replyInput.setOnFocusChangeListener { view, hasFocus ->
            transcriptFrame.layoutParams = transcriptFrame.layoutParams.apply {
                height = if (hasFocus) focusedMessagesHeight else messagesHeight
            }
            val scrollY = currentTranscriptScrollY
            messagesScroll.post { messagesScroll.scrollTo(0, scrollY) }
            overlayView?.let { overlay ->
                runCatching { windowManager.updateViewLayout(overlay, params) }
            }
            if (hasFocus) {
                closeArtifact()
                (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                    .showSoftInput(view, InputMethodManager.SHOW_IMPLICIT)
            }
        }
        return root
    }

    private fun appendMessageBubble(container: LinearLayout, item: ChatHeadMessage, sessionId: String) {
        val outgoing = item.outgoing
        val message = TextView(this).apply {
            text = if (item.attachment) "\uD83D\uDCCE ${item.text}" else item.text
            setTextColor(if (outgoing) Color.WHITE else Color.BLACK)
            textSize = 18f
            background = roundedDrawable(
                if (outgoing) ContextCompat.getColor(context, android.R.color.holo_blue_light) else Color.rgb(239, 240, 244),
                dp(22).toFloat()
            )
            setPadding(dp(18), dp(12), dp(18), dp(12))
            if (item.preview.isNotEmpty()) {
                text = "\u25B6  " + item.text
                setTextColor(Color.rgb(0, 105, 225))
                textSize = 15f
                contentDescription = "Preview " + item.text
                setOnClickListener { showArtifact(item.preview) }
            } else if (item.attachment) {
                contentDescription = "Open ${item.text} in full conversation"
                setOnClickListener { openHappy(sessionId, dismissOverlay = false) }
            } else if (!outgoing) {
                Linkify.addLinks(this, Linkify.WEB_URLS)
                linksClickable = true
            }
        }
        val messageParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        messageParams.gravity = if (outgoing) Gravity.END else Gravity.START
        if (outgoing) {
            messageParams.setMargins(dp(64), dp(8), dp(8), dp(8))
        } else {
            messageParams.setMargins(dp(64), dp(18), dp(8), dp(12))
        }
        if (item.createdAt > 0L) messageParams.bottomMargin = dp(2)
        container.addView(message, messageParams)
        if (item.createdAt > 0L) {
            val date = java.util.Date(item.createdAt)
            val stamp = TextView(this).apply {
                text = android.text.format.DateFormat.getMediumDateFormat(context).format(date) +
                    "  " + android.text.format.DateFormat.getTimeFormat(context).format(date)
                textSize = 12f
                setTextColor(Color.rgb(92, 95, 104))
            }
            container.addView(stamp, LinearLayout.LayoutParams(-2, -2).apply {
                gravity = messageParams.gravity
                setMargins(dp(70), 0, dp(14), dp(5))
            })
        }
    }

    private fun setAvatarImage(imageView: ImageView, avatarUri: String) {
        if (avatarUri.isBlank()) return
        if (avatarUri.startsWith("data:image/")) {
            val base64Data = avatarUri.substringAfter("base64,", missingDelimiterValue = "")
            if (base64Data.isNotBlank()) {
                runCatching {
                    val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    if (bitmap != null) {
                        imageView.setImageBitmap(bitmap)
                    }
                }.onFailure { Log.w(TAG, "Failed to decode chat head avatar", it) }
            }
            return
        }

        runCatching { imageView.setImageURI(Uri.parse(avatarUri)) }
            .onFailure { Log.w(TAG, "Failed to load chat head avatar URI", it) }
    }

    private fun minimizeExpandedOverlay() {
        minimizeOverlayAction?.invoke()
    }

    private fun installDrag(view: View, dismissibleWhenMinimized: Boolean) {
        var startX = 0
        var startY = 0
        var touchX = 0f
        var touchY = 0f
        var moved = false
        var overDismissTarget = false
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop.toFloat()
        view.setOnTouchListener { _, event ->
            val p = params ?: return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = p.x
                    startY = p.y
                    touchX = event.rawX
                    touchY = event.rawY
                    moved = false
                    overDismissTarget = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val deltaX = event.rawX - touchX
                    val deltaY = event.rawY - touchY
                    if (!moved && hypot(deltaX.toDouble(), deltaY.toDouble()) >= touchSlop) {
                        moved = true
                        if (dismissibleWhenMinimized && !isExpanded) {
                            showDismissTarget()
                        }
                    }
                    if (moved) {
                        p.x = startX + deltaX.roundToInt()
                        p.y = (startY + deltaY.roundToInt()).coerceIn(
                            0,
                            (resources.displayMetrics.heightPixels - p.height).coerceAtLeast(0)
                        )
                        overlayView?.let { overlay ->
                            runCatching { windowManager.updateViewLayout(overlay, p) }
                        }
                        if (dismissibleWhenMinimized && !isExpanded) {
                            overDismissTarget = isOverDismissTarget(p)
                            updateDismissTargetState(overDismissTarget)
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        view.performClick()
                    } else if (dismissibleWhenMinimized && !isExpanded && overDismissTarget) {
                        hideDismissTarget()
                        overlayView?.animate()
                            ?.alpha(0f)
                            ?.scaleX(0.35f)
                            ?.scaleY(0.35f)
                            ?.setDuration(180)
                            ?.withEndAction { dismiss(markCurrentNotificationDismissed = true) }
                            ?.start()
                    } else {
                        hideDismissTarget()
                        snapMinimizedBubbleToEdge(p)
                    }
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    hideDismissTarget()
                    overlayView?.apply {
                        alpha = 1f
                        scaleX = 1f
                        scaleY = 1f
                    }
                    true
                }
                else -> true
            }
        }
    }

    private fun showDismissTarget() {
        if (dismissTargetView != null) return
        val size = dp(DISMISS_TARGET_SIZE_DP)
        val target = TextView(this).apply {
            text = "\u00d7"
            textSize = 34f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = circleDrawable(Color.rgb(255, 59, 48))
            alpha = 0f
            scaleX = 0.75f
            scaleY = 0.75f
            elevation = dp(16).toFloat()
            contentDescription = "Drag here to close chat head"
        }
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val targetParams = WindowManager.LayoutParams(
            size,
            size,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            android.graphics.PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (resources.displayMetrics.widthPixels - size) / 2
            y = resources.displayMetrics.heightPixels - size - dp(DISMISS_TARGET_BOTTOM_MARGIN_DP)
        }
        runCatching {
            windowManager.addView(target, targetParams)
            dismissTargetView = target
            dismissTargetParams = targetParams
            target.animate().alpha(0.92f).scaleX(1f).scaleY(1f).setDuration(160).start()
        }.onFailure { Log.w(TAG, "Failed to show chat-head dismiss target", it) }
    }

    private fun isOverDismissTarget(bubbleParams: WindowManager.LayoutParams): Boolean {
        val targetParams = dismissTargetParams ?: return false
        val bubbleCenterX = bubbleParams.x + bubbleParams.width / 2f
        val bubbleCenterY = bubbleParams.y + bubbleParams.height / 2f
        val targetCenterX = targetParams.x + targetParams.width / 2f
        val targetCenterY = targetParams.y + targetParams.height / 2f
        return hypot(
            (bubbleCenterX - targetCenterX).toDouble(),
            (bubbleCenterY - targetCenterY).toDouble()
        ) <= dp(DISMISS_TARGET_ACTIVATION_RADIUS_DP)
    }

    private fun updateDismissTargetState(isActive: Boolean) {
        dismissTargetView?.animate()
            ?.scaleX(if (isActive) 1.18f else 1f)
            ?.scaleY(if (isActive) 1.18f else 1f)
            ?.setDuration(100)
            ?.start()
        overlayView?.alpha = if (isActive) 0.65f else 1f
    }

    private fun hideDismissTarget() {
        val target = dismissTargetView
        dismissTargetView = null
        dismissTargetParams = null
        if (target != null) {
            runCatching { windowManager.removeView(target) }
                .onFailure { Log.w(TAG, "Failed to remove chat-head dismiss target", it) }
        }
        overlayView?.apply {
            alpha = 1f
            scaleX = 1f
            scaleY = 1f
        }
    }

    private fun snapMinimizedBubbleToEdge(layout: WindowManager.LayoutParams) {
        if (isExpanded) return
        val margin = dp(MINIMIZED_BUBBLE_MARGIN_DP)
        layout.x = if (layout.x + layout.width / 2 < resources.displayMetrics.widthPixels / 2) {
            margin
        } else {
            resources.displayMetrics.widthPixels - layout.width - margin
        }
        overlayView?.let { overlay ->
            runCatching { windowManager.updateViewLayout(overlay, layout) }
        }
    }

    private fun iconButton(textValue: String, action: () -> Unit): ImageButton {
        return ImageButton(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = if (textValue == "X") "Close chat head" else "Open Agentic Messenger"
            setImageDrawable(TextDrawable(textValue, ContextCompat.getColor(context, android.R.color.holo_blue_light)))
            setOnClickListener { action() }
        }
    }

    private fun openHappy(
        sessionId: String,
        draft: String = "",
        send: Boolean = false,
        dismissOverlay: Boolean = true,
        nonce: String = System.currentTimeMillis().toString()
    ) {
        val uri = buildHappySessionUri(sessionId, draft, send, nonce)
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            data = uri
        }
        startActivity(intent)
        if (dismissOverlay) {
            dismiss()
        }
    }

    private fun buildHappySessionUri(sessionId: String, draft: String = "", send: Boolean = false, nonce: String): Uri {
        if (sessionId.isBlank()) {
            return Uri.parse("happy:///")
        }

        val uri = StringBuilder("happy:///session/")
            .append(Uri.encode(sessionId))
        if (draft.isNotBlank()) {
            uri.append("?chatHeadDraft=")
                .append(Uri.encode(draft))
                .append("&chatHeadSend=")
                .append(if (send) "1" else "0")
                .append("&chatHeadNonce=")
                .append(Uri.encode(nonce))
        }
        return Uri.parse(uri.toString())
    }

    private fun dismiss(markCurrentNotificationDismissed: Boolean = false) {
        if (markCurrentNotificationDismissed && currentNotificationFingerprint.isNotBlank()) {
            rememberDismissedNotification(this, currentNotificationFingerprint)
        }
        removeOverlay()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun removeOverlay() {
        closeArtifact()
        previewFrame = null
        hideDismissTarget()
        val view = overlayView
        overlayView = null
        params = null
        minimizeOverlayAction = null
        currentSessionId = ""
        visibleSessionId = ""
        currentTranscriptScrollY = 0
        currentTranscriptAtBottom = true
        messagesColumnView = null
        messagesScrollView = null
        scrollToBottomView = null
        unreadBadgeView = null
        workingAnimator?.cancel()
        workingAnimator = null
        workingStatusRow = null
        workingStatusDot = null
        workingStatusText = null
        localWorkingStartedAt = 0L
        wasWorking = false
        if (view != null) {
            runCatching { windowManager.removeView(view) }
                .onFailure { Log.w(TAG, "Failed to remove chat head view", it) }
        }
    }

    private fun updateUnreadBadge() {
        unreadBadgeView?.apply {
            text = when {
                currentUnreadCount > 99 -> "99+"
                currentUnreadCount > 0 -> currentUnreadCount.toString()
                else -> ""
            }
            textSize = if (currentUnreadCount > 99) 10f else 14f
            visibility = if (currentUnreadCount > 0) View.VISIBLE else View.GONE
        }
    }

    private fun startAsForegroundService() {
        val channelId = FOREGROUND_CHANNEL_ID
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Chat heads",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps an open conversation chat head connected"
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(channel)
        }
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.notification_icon)
            .setContentTitle("Agentic Messenger chat head active")
            .setContentText("Tap to open Agentic Messenger")
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
        startForeground(FOREGROUND_NOTIFICATION_ID, notification)
    }

    private fun refreshVisibleSession(sessionId: String) {
        if (overlayView == null || sessionId.isBlank() || sessionId != currentSessionId) {
            return
        }
        val cached = ChatHeadSessionCache.load(this, sessionId) ?: return
        val column = messagesColumnView ?: return
        val scroll = messagesScrollView ?: return
        val wasAtBottom = currentTranscriptAtBottom
        val savedScrollY = currentTranscriptScrollY
        val displayMessages = messagesForDisplay(sessionId, cached.messages)
        column.removeAllViews()
        displayMessages.forEach { message ->
            appendMessageBubble(column, message, sessionId)
        }
        val localWorking = localWorkingStartedAt > 0L &&
            System.currentTimeMillis() - localWorkingStartedAt < LOCAL_WORKING_GRACE_MS
        updateWorkingStatus(cached.isWorking || localWorking)
        if (cached.isWorking) {
            localWorkingStartedAt = 0L
        }
        scroll.post {
            if (wasAtBottom) {
                scroll.fullScroll(View.FOCUS_DOWN)
            } else {
                scroll.scrollTo(0, savedScrollY)
                currentTranscriptAtBottom = false
                scrollToBottomView?.visibility = View.VISIBLE
            }
        }
    }

    private fun updateWorkingStatus(isWorking: Boolean) {
        val row = workingStatusRow ?: return
        val dot = workingStatusDot
        val text = workingStatusText

        workingAnimator?.cancel()
        workingAnimator = null
        dot?.alpha = 1f
        text?.alpha = 1f

        if (!isWorking) {
            row.visibility = View.GONE
            wasWorking = false
            return
        }

        row.visibility = View.VISIBLE
        if (!wasWorking || text?.text.isNullOrBlank()) {
            text?.text = VIBING_MESSAGES.random().lowercase() + "\u2026"
        }
        wasWorking = true

        dot ?: return
        val pulse = ObjectAnimator.ofFloat(dot, View.ALPHA, 1f, 0.25f).apply {
            duration = 800L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = AccelerateDecelerateInterpolator()
        }
        workingAnimator = AnimatorSet().apply {
            play(pulse)
            start()
        }
    }

    private fun notifyPendingReply(sessionId: String, attempt: Int = 0) {
        if (!ChatHeadSessionCache.hasPendingReplies(this, sessionId)) return
        if (attempt == 0) {
            runCatching { ChatHeadReplyService.start(this, sessionId) }
                .onFailure { Log.w(TAG, "Failed to start chat-head reply task", it) }
        }
        ChatHeadModule.emit(this, ChatHeadModule.EVENT_REPLY_QUEUED, sessionId)
        if (attempt < 120) {
            handler.postDelayed({ notifyPendingReply(sessionId, attempt + 1) }, 500)
        }
    }

    private fun emitSessionEvent(eventName: String, sessionId: String, attempt: Int = 0) {
        if (sessionId.isBlank()) return
        if (!ChatHeadModule.emit(this, eventName, sessionId) && attempt < 20) {
            handler.postDelayed({ emitSessionEvent(eventName, sessionId, attempt + 1) }, 500)
        }
    }

    private fun messagesForDisplay(sessionId: String, messages: List<ChatHeadMessage>): List<ChatHeadMessage> {
        // A summary often repeats just the basename of the file presented earlier in this turn.
        val presented = mutableMapOf<String, MutableMap<String, String>>()
        val cachedMessages = messages.map { message ->
            if (message.outgoing) presented.clear()
            if (message.preview.isEmpty()) return@map message
            val target = runCatching { org.json.JSONObject(message.preview) }.getOrNull() ?: return@map message
            if (target.optString("kind") != "file") return@map message
            val uri = target.optString("uri")
            val name = uri.substringAfterLast('/').substringAfterLast('\\')
            if (target.optString("id").contains(":file:")) {
                presented.getOrPut(name) { mutableMapOf() }[uri] = message.preview
            } else if (uri == name) {
                val exact = presented[name]?.values?.singleOrNull()
                if (exact != null) return@map message.copy(preview = exact)
            }
            message
        }
        if (sessionId.isBlank()) return cachedMessages
        val pending = pendingReplies[sessionId].orEmpty()
        if (pending.isEmpty()) return cachedMessages

        val remainingPending = pending.filterNot { pendingMessage ->
            cachedMessages.any { cachedMessage ->
                cachedMessage.outgoing == pendingMessage.outgoing && cachedMessage.text == pendingMessage.text
            }
        }
        if (remainingPending.isEmpty()) {
            pendingReplies.remove(sessionId)
            return cachedMessages
        }
        pendingReplies[sessionId] = remainingPending.toMutableList()
        return cachedMessages + remainingPending
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun roundedDrawable(color: Int, radius: Float): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(color)
            cornerRadius = radius
        }
    }

    private fun circleDrawable(color: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(color)
        }
    }

    private fun circleOutlineProvider(size: Int): ViewOutlineProvider {
        return object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setOval(0, 0, size, size)
            }
        }
    }

    companion object {
        @Volatile
        private var visibleSessionId = ""
        const val ACTION_DISMISS = "com.ex3ndr.happy.chathead.DISMISS"
        const val ACTION_REFRESH = "com.ex3ndr.happy.chathead.REFRESH"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_SESSION_ID = "sessionId"
        const val EXTRA_AVATAR_URI = "avatarUri"
        const val EXTRA_NOTIFICATION_COUNT = "notificationCount"
        const val FOREGROUND_CHANNEL_ID = "happy_chat_heads"
        private const val TAG = "HappyChatHead"
        private const val FOREGROUND_NOTIFICATION_ID = 9031
        private const val DISMISS_PREFS = "happy_chat_head_dismissals"
        private const val DISMISSED_FINGERPRINT = "fingerprint"
        private const val DISMISSED_AT = "dismissedAt"
        private const val DISMISS_SUPPRESSION_MS = 2 * 60 * 1000L
        private const val MINIMIZED_AVATAR_SIZE_DP = 60
        private const val MINIMIZED_BADGE_SIZE_DP = 22
        private const val MINIMIZED_BUBBLE_SIZE_DP = 68
        private const val MINIMIZED_BUBBLE_MARGIN_DP = 4
        private const val DISMISS_TARGET_SIZE_DP = 68
        private const val DISMISS_TARGET_BOTTOM_MARGIN_DP = 48
        private const val DISMISS_TARGET_ACTIVATION_RADIUS_DP = 74
        private const val SYSTEM_DIALOG_REASON = "reason"
        private const val SYSTEM_DIALOG_REASON_HOME_KEY = "homekey"
        private const val LOCAL_WORKING_GRACE_MS = 5_000L
        private val VIBING_MESSAGES = listOf(
            "Accomplishing", "Actioning", "Actualizing", "Baking", "Booping", "Brewing",
            "Calculating", "Cerebrating", "Channelling", "Churning", "Clauding", "Coalescing",
            "Cogitating", "Computing", "Combobulating", "Concocting", "Conjuring", "Considering",
            "Contemplating", "Cooking", "Crafting", "Creating", "Crunching", "Deciphering",
            "Deliberating", "Determining", "Discombobulating", "Divining", "Doing", "Effecting",
            "Elucidating", "Enchanting", "Envisioning", "Finagling", "Flibbertigibbeting", "Forging",
            "Forming", "Frolicking", "Generating", "Germinating", "Hatching", "Herding", "Honking",
            "Ideating", "Imagining", "Incubating", "Inferring", "Manifesting", "Marinating",
            "Meandering", "Moseying", "Mulling", "Mustering", "Musing", "Noodling", "Percolating",
            "Perusing", "Philosophising", "Pontificating", "Pondering", "Processing", "Puttering",
            "Puzzling", "Reticulating", "Ruminating", "Scheming", "Schlepping", "Shimmying",
            "Simmering", "Smooshing", "Spelunking", "Spinning", "Stewing", "Sussing",
            "Synthesizing", "Thinking", "Tinkering", "Transmuting", "Unfurling", "Unravelling",
            "Vibing", "Wandering", "Whirring", "Wibbling", "Wizarding", "Working", "Wrangling"
        )

        fun canDrawOverlays(context: Context): Boolean {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
        }

        fun start(
            context: Context,
            title: String?,
            body: String?,
            sessionId: String?,
            avatarUri: String?,
            notificationCount: Int = 0
        ) {
            val resolvedTitle = title.orEmpty().ifBlank { "Agentic Messenger" }
            val resolvedBody = body.orEmpty().ifBlank { "New message" }
            if (isDismissedNotification(context, notificationFingerprint(resolvedTitle, resolvedBody))) {
                return
            }
            val intent = Intent(context, ChatHeadOverlayService::class.java).apply {
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
                putExtra(EXTRA_SESSION_ID, sessionId)
                putExtra(EXTRA_AVATAR_URI, avatarUri)
                putExtra(EXTRA_NOTIFICATION_COUNT, notificationCount)
            }
            context.startService(intent)
        }

        private fun notificationFingerprint(title: String, body: String): String {
            val normalizedTitle = title.trim()
            val normalizedBody = body.trim()
            return "${normalizedTitle.length}:$normalizedTitle$normalizedBody"
        }

        private fun rememberDismissedNotification(context: Context, fingerprint: String) {
            context.getSharedPreferences(DISMISS_PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString(DISMISSED_FINGERPRINT, fingerprint)
                .putLong(DISMISSED_AT, System.currentTimeMillis())
                .apply()
        }

        private fun isDismissedNotification(context: Context, fingerprint: String): Boolean {
            if (fingerprint.isBlank()) return false
            val preferences = context.getSharedPreferences(DISMISS_PREFS, Context.MODE_PRIVATE)
            val dismissedAt = preferences.getLong(DISMISSED_AT, 0L)
            return preferences.getString(DISMISSED_FINGERPRINT, null) == fingerprint &&
                System.currentTimeMillis() - dismissedAt in 0 until DISMISS_SUPPRESSION_MS
        }

        fun activeSessionId(): String = visibleSessionId

        fun refresh(context: Context, sessionId: String) {
            if (sessionId.isBlank() || visibleSessionId != sessionId) return
            val intent = Intent(context, ChatHeadOverlayService::class.java).apply {
                action = ACTION_REFRESH
                putExtra(EXTRA_SESSION_ID, sessionId)
            }
            context.startService(intent)
        }
    }
}
