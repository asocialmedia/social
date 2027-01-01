package expo.modules.feedrenderer

import android.content.Context
import android.graphics.Canvas
import android.view.View
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

// The viewport clips after recording. Avoid recording text and SVG display
// lists for the other queued rows on the first pixel of a pull. All rows stay
// mounted and measured, including the one the reader may reach next.
class FeedStripView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private var exposed = 0

  fun expose(distance: Int) {
    if (distance == exposed) return
    val previousTop = height - exposed
    val nextTop = height - distance
    exposed = distance
    // Within one row, clip and translation change on the RenderNode alone.
    for (index in childCount - 1 downTo 0) {
      val bottom = getChildAt(index).bottom
      if ((bottom > previousTop) != (bottom > nextTop)) {
        invalidate()
        break
      }
    }
  }

  override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean {
    if (child.bottom <= height - exposed) return false
    return super.drawChild(canvas, child, drawingTime)
  }
}
