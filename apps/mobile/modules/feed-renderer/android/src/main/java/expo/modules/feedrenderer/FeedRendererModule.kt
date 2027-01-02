package expo.modules.feedrenderer

import android.app.ActivityManager
import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedRef
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

class FeedRendererModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FeedRenderer")
    Constant("stripHandoff") { true }
    Constant("partialPull") { true }
    Constant("pillBlur") { Build.VERSION.SDK_INT >= 31 }
    View(FeedRendererView::class) {
      Prop("feedTravel") { view: FeedRendererView, value: Float ->
        view.travel = value
      }
      Prop("handoffHeight") { view: FeedRendererView, value: Float ->
        view.handoffHeight = value
      }
      Prop("headerInset") { view: FeedRendererView, value: Float ->
        view.inset = value
      }
      OnViewDidUpdateProps { view: FeedRendererView -> view.compose() }
    }
    Constant("clippedStrip") { true }
    View(FeedStripView::class) { Name("FeedStripView") }
    Constant("directPhoto") { true }
    View(FeedPhotoView::class) {
      Name("FeedPhotoView")
      Prop("photo") { view: FeedPhotoView, image: SharedRef<Drawable>? ->
        view.photo = image?.ref
      }
    }
    View(FeedGlassView::class) { Name("FeedGlassView") }
  }
}

// Fabric owns measurement and recycling. Only the list, the adjacent strip
// and the optional jump card participate in this frame, regardless of depth.
class FeedRendererView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), ReactPointerEventsView {
  // ExpoView inherits horizontal LinearLayout. Fabric already positions every
  // child. A second Android layout can move a surviving row one screen to
  // the right when the strip changes height but that row keeps its metrics.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit

  var travel = 0f
  var inset = 0f
  var handoffHeight = 0f
  private var touchedDuringHandoff = false

  // Canvas translation does not move hit targets. While the strip is moving,
  // a new touch belongs to the enclosing pan, never a covered media button.
  // Both Fabric and Gesture Handler consult this before choosing a target.
  override val pointerEvents: PointerEvents
    get() = if (timelineShift > 0 && travel > 0f) PointerEvents.BOX_ONLY else PointerEvents.AUTO

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    (event.actionMasked == MotionEvent.ACTION_DOWN && pointerEvents == PointerEvents.BOX_ONLY) ||
      super.onInterceptTouchEvent(event)

  // Once placement has started, a new finger owns the real list immediately.
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN && handoffHeight > 0f) {
      touchedDuringHandoff = true
      retiredTravel = travel
      compose()
    }
    return super.dispatchTouchEvent(event)
  }

  private val crop = Rect()
  private val lowMemory = context.getSystemService(ActivityManager::class.java)?.isLowRamDevice != false
  private var cachedList: View? = null
  private var readers = 0
  internal var scene: FeedScene? = null
    private set

  internal fun readScene(attach: Boolean) {
    if (Build.VERSION.SDK_INT < 31) return
    readers += if (attach) 1 else -1
    if (attach && readers == 1) {
      scene = FeedScene()
      invalidate()
    } else if (readers == 0) {
      scene?.node?.discardDisplayList()
      scene = null
      invalidate()
    }
  }

  override fun dispatchDraw(canvas: Canvas) {
    val recording = scene
    if (recording == null || !canvas.isHardwareAccelerated || Build.VERSION.SDK_INT < 31) {
      super.dispatchDraw(canvas)
      return
    }
    // Draw once. Both the screen and the pill reference the same display list.
    val node = recording.node
    // Share the viewport layer between the screen and its small blur samples.
    // A moving pull already caches the timeline. Never retain both layers.
    node.setUseCompositingLayer(cachedList == null && canCache(this), null)
    node.setPosition(0, 0, width, height)
    val frame = node.beginRecording()
    try {
      super.dispatchDraw(frame)
    } finally {
      node.endRecording()
    }
    canvas.drawRenderNode(node)
  }

  // Reuse one viewport texture while dragging, never the full scroll content.
  // Cap the RGBA layer at 16 MiB and release it on handoff or detachment.
  private fun canCache(view: View) =
    !lowMemory && isHardwareAccelerated && view.width.toLong() * view.height in 1L..4194304L

  private fun cacheTimeline(view: View?) {
    if (cachedList === view) return
    cachedList?.setLayerType(LAYER_TYPE_NONE, null)
    cachedList = null
    if (view == null || !canCache(view) || view.layerType != LAYER_TYPE_NONE) return
    view.setLayerType(LAYER_TYPE_HARDWARE, null)
    cachedList = view
  }

  // Moving a ScrollView ancestor also moves its local touch coordinates.
  // Translate only the recorded draw so the list never consumes its own pull.
  private var timelineShift = 0
  private var exposedStrip = 0
  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean {
    if (child is FeedStripView) {
      return child.drawExposed(canvas, (inset * resources.displayMetrics.density).roundToInt(), exposedStrip, drawingTime)
    }
    if (timelineShift == 0 || child !== getChildAt(0)) {
      return super.drawChild(canvas, child, drawingTime)
    }
    val save = canvas.save()
    try {
      // A short preview can expose the scrolled row above it while the
      // composer expands. Only the region below the preview belongs to it.
      canvas.translate(0f, timelineShift.toFloat())
      canvas.clipRect(0, (inset * resources.displayMetrics.density).roundToInt(), child.width, child.height)
      return super.drawChild(canvas, child, drawingTime)
    } finally {
      canvas.restoreToCount(save)
    }
  }

  private var neighbour: View? = null
  private var retiredTravel = 0f

  // Each preview row is a non-collapsible keyed view. The last one is
  // adjacent to the reader. Fabric can mount the new rows before a
  // Reanimated reset arrives, or replay the old distance after that reset.
  // Validate the actual row identity at draw time, independent of prop order.
  private fun adjacentRow(): View? {
    val strip = getChildAt(1) as? ViewGroup ?: return null
    return strip.getChildAt(strip.childCount - 1)
  }

  private val beforeDraw = ViewTreeObserver.OnPreDrawListener {
    if (neighbour !== adjacentRow()) {
      retiredTravel = travel
      compose()
    }
    true
  }

  private fun observeNeighbour(row: View?) {
    if (row === neighbour) return
    if (neighbour != null && viewTreeObserver.isAlive) {
      viewTreeObserver.removeOnPreDrawListener(beforeDraw)
    }
    neighbour = row
    if (row != null) viewTreeObserver.addOnPreDrawListener(beforeDraw)
  }

  override fun onDetachedFromWindow() {
    observeNeighbour(null)
    retiredTravel = 0f
    travel = 0f
    handoffHeight = 0f
    touchedDuringHandoff = false
    timelineShift = 0
    exposedStrip = 0
    cacheTimeline(null)
    super.onDetachedFromWindow()
  }

  private val resized = OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> compose() }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    child.addOnLayoutChangeListener(resized)
    compose()
  }

  override fun onViewRemoved(child: View) {
    if (cachedList === child) cacheTimeline(null)
    child.removeOnLayoutChangeListener(resized)
    child.clipBounds = null
    child.translationY = 0f
    child.visibility = VISIBLE
    super.onViewRemoved(child)
    compose()
  }

  fun compose() {
    if (childCount == 0) {
      observeNeighbour(null)
      return
    }
    if (travel != 0f && travel != retiredTravel) retiredTravel = 0f
    val retiring = travel != 0f && retiredTravel == travel
    if (travel == 0f || retiring || !isAttachedToWindow) {
      observeNeighbour(null)
    } else if (neighbour == null) {
      observeNeighbour(adjacentRow())
    }
    val density = resources.displayMetrics.density
    val top = (inset * density).roundToInt()
    // The real row has already been prepended. Keep its keyed, decoded preview
    // over just the exposed suffix until the receiving cell can draw. Applying
    // the old translation to the timeline here would move the post twice.
    if (handoffHeight == 0f) touchedDuringHandoff = false
    val holding = handoffHeight > 0f && !touchedDuringHandoff && travel >= 0f
    val target = if (travel < 0) 2 else 1
    val layer = getChildAt(target)
    val visible = when {
      holding -> handoffHeight
      retiring -> 0f
      else -> abs(travel)
    }
    val distance = min((visible * density).roundToInt(), layer?.height ?: 0)
    val shift = if (holding) 0 else distance
    cacheTimeline(if (travel > 0 && shift > 0) getChildAt(0) else null)
    val strip = if (target == 1) distance else 0
    if (timelineShift != shift || exposedStrip != strip) {
      exposedStrip = strip
      timelineShift = shift
      invalidate()
    }
    for (index in 1 until childCount) {
      val card = getChildAt(index)
      if (index != target || distance == 0) {
        if (card.visibility != INVISIBLE) card.visibility = INVISIBLE
        continue
      }
      if (card is FeedStripView) {
        if (card.visibility != VISIBLE) card.visibility = VISIBLE
        continue
      }
      // Clip the exposed suffix before compositing. No captures or bitmap
      // copies, and the inactive card never participates in a draw pass.
      crop.set(0, card.height - distance, card.width, card.height)
      card.clipBounds = crop
      card.translationY = (top + distance).toFloat()
      if (card.visibility != VISIBLE) card.visibility = VISIBLE
    }
  }
}
