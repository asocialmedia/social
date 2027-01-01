package expo.modules.feedrenderer

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.drawable.Drawable
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.min
import kotlin.math.roundToInt

// An already decoded still must be present on the receiving cell's first draw.
// The preview can share its drawable, so restore its bounds after painting.
class FeedPhotoView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val previous = Rect()
  var photo: Drawable? = null
    set(value) {
      field = value
      invalidate()
    }

  override fun dispatchDraw(canvas: Canvas) {
    val image = photo ?: return
    if (width <= 0 || height <= 0) return
    val w = image.intrinsicWidth.takeIf { it > 0 } ?: width
    val h = image.intrinsicHeight.takeIf { it > 0 } ?: height
    val scale = min(width.toFloat() / w, height.toFloat() / h)
    val x = ((width - w * scale) / 2).roundToInt()
    val y = ((height - h * scale) / 2).roundToInt()
    image.copyBounds(previous)
    try {
      image.setBounds(x, y, width - x, height - y)
      image.draw(canvas)
    } finally {
      image.bounds = previous
    }
  }
}
