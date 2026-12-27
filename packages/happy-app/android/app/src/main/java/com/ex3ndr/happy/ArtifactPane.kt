package com.ex3ndr.happy

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.text.TextUtils
import android.util.Base64
import android.view.Gravity
import android.webkit.*
import android.widget.*
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

// A single native viewer shared by the activity dialog and the floating conversation.
class ArtifactPane(context: Context, private val session: String, target: String,
                   close: () -> Unit) : LinearLayout(context) {
    companion object {
        val pending = ConcurrentHashMap<String, ArtifactPane>()
        private const val LIMIT = 5L * 1024 * 1024 * 1024
        private data class Handoff(val session: String, val uri: Uri, val file: File, val mime: String)
        private var handoff: Handoff? = null
    }

    private val spec = JSONObject(target)
    private val token = UUID.randomUUID().toString()
    private val origin = "https://$token.invalid"
    private val remote = spec.optString("kind") == "url"
    private val uri = Uri.parse(spec.getString("uri"))
    private val title = spec.optString("title").ifBlank { "Preview" }
    private val directory = File(context.cacheDir, "previews/$token")
    private val file = File(directory, title.replace(Regex("[^A-Za-z0-9._ -]"), "_").takeLast(160).trim('.').ifBlank { "file" })
    private val body = FrameLayout(context)
    private val status = TextView(context).apply {
        gravity = Gravity.CENTER
        setTextColor(Color.DKGRAY)
        text = "Reading file from computer…"
    }
    private var web: WebView? = null
    private var pdf: PdfRenderer? = null
    private var releaseAudio: (() -> Unit)? = null
    private var mime = ""
    private var sourceMime = ""
    private var displayFile = file
    private val blend = !remote && uri.toString().endsWith(".blend", ignoreCase = true)
    private val exports = ArrayDeque(listOf(".agentic-preview.glb", "-Preview.glb", ".glb"))
    private var exportName = ""
    private var shared = false
    private var expected = 0L
    private val bar = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private fun action(label: String, click: () -> Unit) = TextView(context).apply {
        text = label
        textSize = 15f
        gravity = Gravity.CENTER
        setPadding(dp(8), 0, dp(8), 0)
        minimumWidth = dp(44)
        setTextColor(Color.rgb(0, 112, 235))
        isFocusable = true
        setOnClickListener { click() }
    }

    init {
        orientation = VERTICAL
        setBackgroundColor(Color.WHITE)
        isClickable = true
        addView(bar, -1, dp(46))
        bar.addView(action("Close", close), -2, -1)
        if (context is android.app.Activity && ChatHeadOverlayService.canDrawOverlays(context)) {
            bar.addView(action("Float") {
                // Transfer ownership once, without caching subsequent opens of a changed file.
                if (!shared && !remote && sourceMime.isNotEmpty() && file.isFile) {
                    val item = Handoff(session, uri, file, sourceMime)
                    handoff = item
                    shared = true
                    android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                        if (handoff === item) handoff = null
                        item.file.delete()
                        item.file.parentFile?.delete()
                    }, 60000)
                }
                context.startService(Intent(context, ChatHeadOverlayService::class.java)
                    .setAction("float-preview").putExtra("conversation", session)
                    .putExtra("previewTarget", spec.toString()))
                close()
            }, -2, -1)
        }
        bar.addView(TextView(context).apply {
            text = title
            textSize = 16f
            setTextColor(Color.BLACK)
            gravity = Gravity.CENTER
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.MIDDLE
            setOnClickListener { Toast.makeText(context, uri.toString(), Toast.LENGTH_LONG).show() }
        }, LayoutParams(0, -1, 1f))
        addView(body, LayoutParams(-1, 0, 1f))
        body.addView(status, -1, -1)
        val item = handoff
        if (context is ChatHeadOverlayService && item?.session == session &&
            (item.uri == uri || (uri.scheme == null && !uri.toString().startsWith("/") &&
                item.uri.toString().endsWith("/" + uri.toString()))) &&
            directory.mkdirs() && item.file.renameTo(file)) {
            handoff = null
            expected = file.length()
            post { if (isAttachedToWindow) finish(item.mime, "") }
        } else if (remote && uri.scheme in listOf("https", "http") && uri.host != null) {
            bar.addView(action("Open") { launch(Intent(Intent.ACTION_VIEW, uri)) }, -2, -1)
            browser(true).loadUrl(uri.toString())
        } else if (!remote && (uri.scheme?.length ?: 0) <= 1) {
            requestFile(uri.toString())
        } else status.text = "Unsupported address."
    }

    private fun requestFile(path: String) {
        pending[token] = this
        val request = JSONObject().put("token", token).put("uri", path).put("title", title)
        runCatching {
            context.startService(Intent(context, ChatHeadReplyService::class.java).apply {
                putExtra("sessionId", session)
                putExtra("preview", request.toString())
            })
        }.onFailure {
            pending.remove(token)
            status.text = "Open Agentic Messenger to reconnect."
        }
    }

    // Only the presentation file changes. Open and Share always use the original source.
    private fun nextExport() {
        if (displayFile != file) displayFile.delete()
        expected = 0L
        val stem = uri.toString().dropLast(".blend".length)
        if (exports.isEmpty()) {
            status.text = "No readable 3D export found. Export " + stem.substringAfterLast('/').substringAfterLast('\\') +
                ".glb beside the Blender file, then reopen it."
            return
        }
        val suffix = exports.removeFirst()
        val generated = suffix == ".agentic-preview.glb"
        val path = (if (generated) uri.toString() else stem) + suffix
        exportName = if (generated) "Blender scene" else path.substringAfterLast('/').substringAfterLast('\\')
        displayFile = File(directory, "scene.glb")
        status.text = if (generated) "Rendering with Blender on your PC…" else "Looking for $exportName…"
        requestFile(path)
    }

    private fun launch(intent: Intent) {
        runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .onFailure { Toast.makeText(context, "No compatible app found.", Toast.LENGTH_SHORT).show() }
    }

    @Synchronized fun append(data: String, total: Long): Int {
        if (pending[token] !== this) return 0
        if (expected == 0L) {
            if (displayFile != file) require(total <= 128L * 1024 * 1024) { "Export too large." }
            require(total in 1..LIMIT) { "File exceeds 5 GiB." }
            directory.mkdirs()
            require(directory.usableSpace > total + 32L * 1024 * 1024) { "Not enough free space on phone." }
            expected = total
        }
        val bytes = Base64.decode(data, Base64.DEFAULT)
        require(bytes.isNotEmpty() && total == expected && displayFile.length() + bytes.size <= total)
        displayFile.appendBytes(bytes)
        val percent = displayFile.length() * 100 / total
        post { if (pending.containsKey(token)) status.text = "Loading preview · $percent%" }
        return bytes.size
    }

    fun finish(type: String, error: String) {
        val incomplete = error.isNotEmpty() || expected == 0L || displayFile.length() != expected
        if (displayFile != file) {
            val valid = !incomplete && type == "model/gltf-binary" && runCatching {
                displayFile.inputStream().use { input ->
                    val magic = ByteArray(4)
                    input.read(magic) == 4 && magic.contentEquals("glTF".toByteArray())
                }
            }.getOrDefault(false)
            if (!valid) return nextExport()
            addView(TextView(context).apply {
                text = "Preview: $exportName"
                gravity = Gravity.CENTER
                setTextColor(Color.DKGRAY)
                textSize = 12f
            }, 1, LayoutParams(-1, -2))
        } else if (incomplete) {
            status.text = error.ifEmpty { "Empty or incomplete file." }
            return
        } else {
            sourceMime = type
            bar.addView(action("Open") { send(false) }, -2, -1)
            bar.addView(action("Share") { send(true) }, -2, -1)
            if (blend) return nextExport()
        }
        mime = type
        runCatching {
            when {
                mime == "application/pdf" -> pages()
                mime.startsWith("audio/") -> audio()
                mime.startsWith("model/") && expected > 128L * 1024 * 1024 ->
                    status.text = "Large 3D file. Use Open or Share to view it externally."
                mime == "text/html" -> browser(false).loadUrl("$origin/file")
                else -> browser(false).loadUrl("$origin/view")
            }
        }.onFailure { status.text = "Preview unavailable. Use Open or Share." }
    }

    private fun send(share: Boolean) {
        val content = FileProvider.getUriForFile(context, context.packageName + ".FileSystemFileProvider", file)
        val intent = if (share) Intent(Intent.ACTION_SEND).setType(sourceMime).putExtra(Intent.EXTRA_STREAM, content)
            else Intent(Intent.ACTION_VIEW).setDataAndType(content, sourceMime)
        shared = true
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        launch(if (share) Intent.createChooser(intent, title) else intent)
    }

    // Play the completed local file directly. WebView range reads can stall mid-track.
    @Suppress("DEPRECATION") // Audio focus API shared with Android 7.
    private fun audio() {
        val player = MediaPlayer()
        val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val play = action("Play") {}
        val time = TextView(context).apply { setTextColor(Color.DKGRAY); gravity = Gravity.CENTER }
        val seek = SeekBar(context).apply { contentDescription = "Playback position" }
        val controls = LinearLayout(context).apply {
            orientation = VERTICAL
            gravity = Gravity.CENTER
            addView(time, -1, dp(30))
            addView(seek, -1, dp(48))
            addView(play, -1, dp(48))
        }
        var closed = false
        var dragging = false
        var ended = false
        fun clock(ms: Int) = "%d:%02d".format(ms / 60000, ms / 1000 % 60)
        fun show(ms: Int) {
            seek.progress = ms
            time.text = "${clock(ms)} / ${clock(seek.max)}"
        }
        val tick = object : Runnable {
            override fun run() {
                if (closed || !player.isPlaying) return
                if (!dragging) show(player.currentPosition)
                controls.postDelayed(this, 250)
            }
        }
        val focus = AudioManager.OnAudioFocusChangeListener { change ->
            if (change < 0 && !closed && player.isPlaying) play.performClick()
        }
        fun stopped() {
            controls.removeCallbacks(tick)
            play.text = "Play"
            manager.abandonAudioFocus(focus)
        }
        releaseAudio = {
            closed = true
            stopped()
            player.release()
        }
        fun fail() {
            releaseAudio?.invoke()
            releaseAudio = null
            body.removeView(controls)
            status.text = "Unable to play audio. Use Open or Share."
        }
        player.setOnErrorListener { _, _, _ -> if (!closed) fail(); true }
        player.setOnPreparedListener {
            if (closed) return@setOnPreparedListener
            seek.max = player.duration.coerceAtLeast(1)
            show(0)
            status.text = ""
            body.addView(controls, -1, -1)
        }
        player.setOnCompletionListener {
            if (!closed) {
                ended = true
                stopped()
                show(seek.max)
                play.text = "Replay"
            }
        }
        play.setOnClickListener {
            if (closed) return@setOnClickListener
            if (player.isPlaying) {
                player.pause()
                stopped()
            } else if (manager.requestAudioFocus(focus, AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                if (ended) player.seekTo(0)
                ended = false
                player.start()
                play.text = "Pause"
                tick.run()
            } else Toast.makeText(context, "Audio is in use.", Toast.LENGTH_SHORT).show()
        }
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onStartTrackingTouch(bar: SeekBar) { dragging = true }
            override fun onStopTrackingTouch(bar: SeekBar) {
                dragging = false
                onProgressChanged(bar, bar.progress, true)
            }
            override fun onProgressChanged(bar: SeekBar, value: Int, fromUser: Boolean) {
                if (closed || !fromUser) return
                show(value)
                if (!dragging) {
                    if (ended) play.text = "Play"
                    ended = false
                    player.seekTo(value)
                }
            }
        })
        runCatching {
            file.inputStream().use { player.setDataSource(it.fd) }
            player.prepareAsync()
        }.onFailure { fail() }
    }

    private fun pages() {
        val doc = PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))
        pdf = doc
        val column = LinearLayout(context).apply { orientation = VERTICAL }
        val image = ImageView(context)
        column.addView(image, LayoutParams(-1, 0, 1f))
        val nav = LinearLayout(context).apply { gravity = Gravity.CENTER }
        val count = TextView(context).apply { setTextColor(Color.BLACK) }
        var page = 0
        fun draw(index: Int) {
            if (index !in 0 until doc.pageCount) return
            runCatching {
                doc.openPage(index).use {
                    val scale = 1600f / maxOf(it.width, it.height, 1)
                    val bitmap = Bitmap.createBitmap((it.width * scale).toInt(), (it.height * scale).toInt(), Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(Color.WHITE)
                    it.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    image.setImageBitmap(bitmap)
                    page = index
                    count.text = "${page + 1} / ${doc.pageCount}"
                }
            }.onFailure { count.text = "Page unavailable" }
        }
        nav.addView(action("Previous") { draw(page - 1) }, -2, -1)
        nav.addView(count)
        nav.addView(action("Next") { draw(page + 1) }, -2, -1)
        column.addView(nav, -1, dp(44))
        draw(0)
        status.visibility = GONE
        body.addView(column, -1, -1)
    }

    private fun browser(online: Boolean): WebView {
        val view = WebView(context)
        web = view
        view.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        // No JavascriptInterface. Local files are confined to a fresh, offline origin.
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean =
                !online || r.url.scheme !in listOf("http", "https")
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                if (online) return null
                return when (r.url.toString()) {
                    "$origin/view" -> WebResourceResponse("text/html", "utf-8",
                        """<meta name="viewport" content="width=device-width,initial-scale=1"><body data-type="$mime" data-blend="$blend"><script src="/viewer.js"></script>""".byteInputStream())
                    "$origin/viewer.js" -> WebResourceResponse("application/javascript", "utf-8", context.assets.open("viewer.js"))
                    "$origin/file" -> runCatching { resource(r) }.getOrElse { WebResourceResponse("text/plain", null, null) }
                    else -> WebResourceResponse("text/plain", null, null)
                }
            }
        }
        body.addView(view, -1, -1)
        return view
    }

    private fun resource(request: WebResourceRequest): WebResourceResponse {
        val range = request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.value
        val match = range?.let { Regex("bytes=(\\d+)-(\\d*)").matchEntire(it) }
        val start = match?.groupValues?.get(1)?.toLong() ?: 0L
        val end = minOf(expected - 1, match?.groupValues?.get(2)?.toLongOrNull() ?: Long.MAX_VALUE)
        require(start in 0..end)
        val input = displayFile.inputStream()
        input.channel.position(start)
        val stream = object : java.io.FilterInputStream(input) {
            var left = end - start + 1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (left <= 0) return -1
                return super.read(b, off, minOf(left, len.toLong()).toInt()).also { if (it > 0) left -= it }
            }
            override fun read(): Int = if (left-- > 0) super.read() else -1
        }
        val headers = mutableMapOf("Content-Length" to (end - start + 1).toString(),
            "Accept-Ranges" to "bytes", "Cache-Control" to "no-store")
        if (match != null) headers["Content-Range"] = "bytes $start-$end/$expected"
        return WebResourceResponse(mime, if (mime.startsWith("text/")) "utf-8" else null,
            if (match != null) 206 else 200, if (match != null) "Partial Content" else "OK", headers, stream)
    }

    @Synchronized fun dispose() {
        pending.remove(token)
        releaseAudio?.invoke()
        releaseAudio = null
        web?.let { body.removeView(it); it.destroy() }
        pdf?.close()
        if (displayFile != file) displayFile.delete()
        if (!shared) file.delete()
        else if (handoff?.file != file) {
            val expired = file
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                expired.delete()
                expired.parentFile?.delete()
            }, 3600000)
        }
        directory.delete()
    }
}
