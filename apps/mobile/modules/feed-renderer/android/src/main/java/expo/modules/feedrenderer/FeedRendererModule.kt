package expo.modules.feedrenderer

import android.app.ActivityManager
import android.content.Context
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

class FeedRendererModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FeedRenderer")
    Constant("partialPull") { true }
    View(FeedRendererView::class) {
      Prop("feedTravel") { view: FeedRendererView, value: Float ->
        view.travel = value
      }
      Prop("headerInset") { view: FeedRendererView, value: Float ->
        view.inset = value
      }
      OnViewDidUpdateProps { view: FeedRendererView -> view.compose() }
    }
  }
}

// Fabric owns measurement and recycling. Only the list, the adjacent strip
// and the optional jump card participate in this frame, regardless of depth.
class FeedRendererView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var travel = 0f
  var inset = 0f
  private val crop = Rect()
  private val lowMemory = context.getSystemService(ActivityManager::class.java)?.isLowRamDevice != false
  private var cachedList: View? = null

  // Reuse one viewport texture while dragging, never the full scroll content.
  // Cap the RGBA layer at 16 MiB and release it on handoff or detachment.
  private fun cacheTimeline(view: View?) {
    if (cachedList === view) return
    cachedList?.setLayerType(LAYER_TYPE_NONE, null)
    cachedList = null
    if (view == null || lowMemory || !isHardwareAccelerated ||
        view.layerType != LAYER_TYPE_NONE || view.width.toLong() * view.height !in 1L..4194304L) return
    view.setLayerType(LAYER_TYPE_HARDWARE, null)
    cachedList = view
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
    val target = if (travel < 0) 2 else 1
    val layer = getChildAt(target)
    val distance = if (retiring) 0 else min((abs(travel) * density).roundToInt(), layer?.height ?: 0)
    val timeline = getChildAt(0)
    cacheTimeline(if (travel > 0 && distance > 0) timeline else null)
    timeline.translationY = distance.toFloat()
    for (index in 1 until childCount) {
      val card = getChildAt(index)
      if (index != target || distance == 0) {
        if (card.visibility != INVISIBLE) card.visibility = INVISIBLE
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
