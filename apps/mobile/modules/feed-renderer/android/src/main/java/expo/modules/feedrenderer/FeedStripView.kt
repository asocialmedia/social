package expo.modules.feedrenderer

import android.content.Context
import android.graphics.Canvas
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

// Fabric lays out the strip above the viewport. Draw each exposed child
// directly into the viewport's recording, anchored to the reading edge.
// A cached offscreen strip can otherwise replay an empty row after a prepend.
class FeedStripView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // ExpoView inherits horizontal LinearLayout. Fabric already positions every
  // child. A second Android layout can move a surviving row one screen to
  // the right when the strip changes height but that row keeps its metrics.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit

  fun drawExposed(canvas: Canvas, top: Int, distance: Int, drawingTime: Long): Boolean {
    if (distance <= 0 || width <= 0) return false
    val save = canvas.save()
    try {
      var bottom = top + distance
      if (!canvas.clipRect(0, top, width, bottom)) return false
      canvas.translate(0f, (bottom - height).toFloat())
      background?.draw(canvas)
      var origin = bottom - height
      var animate = false
      for (index in childCount - 1 downTo 0) {
        if (bottom <= top) break
        val row = getChildAt(index)
        val nextOrigin = bottom - row.bottom
        canvas.translate(0f, (nextOrigin - origin).toFloat())
        origin = nextOrigin
        animate = super.drawChild(canvas, row, drawingTime) || animate
        bottom -= row.height
      }
      return animate
    } finally {
      canvas.restoreToCount(save)
    }
  }
}
