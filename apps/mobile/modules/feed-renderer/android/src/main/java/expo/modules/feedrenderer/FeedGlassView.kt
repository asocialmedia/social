package expo.modules.feedrenderer

import android.content.Context
import android.graphics.Canvas
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.ceil

@RequiresApi(31)
internal class FeedScene {
  val node = RenderNode("Home viewport")
}

// Each pill samples its own rectangle from the local feed. No bitmap readback,
// JS scroll updates, full-screen blur layer or second traversal of the rows.
class FeedGlassView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private var source: FeedRendererView? = null
  private val origin = IntArray(2)
  private val position = IntArray(2)
  private var xOffset = 0
  private var yOffset = 0
  private var patch: GlassPatch? = null

  // The overlay and viewport are siblings in the same tab. Resolve once on
  // attachment after Fabric has mounted both branches, without walking cells.
  private fun viewport(): FeedRendererView? {
    var branch: View = this
    while (true) {
      val host = branch.parent as? ViewGroup ?: return null
      val first = host.getChildAt(0)
      if (first is FeedRendererView) return first
      branch = host
    }
  }

  private val align = ViewTreeObserver.OnPreDrawListener {
    if (source?.isAttachedToWindow == false) {
      source?.readScene(false)
      source = null
      invalidate()
    }
    if (source == null) {
      viewport()?.let {
        source = it
        it.readScene(true)
        invalidate()
      }
    }
    source?.let {
      it.getLocationInWindow(origin)
      getLocationInWindow(position)
      val dx = position[0] - origin[0]
      val dy = position[1] - origin[1]
      if (dx != xOffset || dy != yOffset) {
        xOffset = dx
        yOffset = dy
        invalidate()
      }
    }
    true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (Build.VERSION.SDK_INT >= 31 && isHardwareAccelerated) {
      patch = GlassPatch(resources.displayMetrics.density)
      viewTreeObserver.addOnPreDrawListener(align)
    }
  }

  override fun onDetachedFromWindow() {
    if (viewTreeObserver.isAlive) viewTreeObserver.removeOnPreDrawListener(align)
    source?.readScene(false)
    source = null
    patch = null
    super.onDetachedFromWindow()
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (Build.VERSION.SDK_INT < 31 || !canvas.isHardwareAccelerated) return
    val scene = source?.scene ?: return
    patch?.paint(canvas, scene.node, xOffset, yOffset, width, height)
  }
}

@RequiresApi(31)
private class GlassPatch(private val density: Float) {
  // Filter in density-independent pixels with a gutter for the blur kernel.
  private val gutter = 16
  private val blur = RenderNode("Unseen posts").apply {
    setRenderEffect(RenderEffect.createBlurEffect(10f, 10f, Shader.TileMode.CLAMP))
  }

  fun paint(canvas: Canvas, scene: RenderNode, x: Int, y: Int, width: Int, height: Int) {
    val w = ceil(width / density).toInt() + 2 * gutter
    val h = ceil(height / density).toInt() + 2 * gutter
    blur.setPosition(0, 0, w, h)
    val sample = blur.beginRecording()
    try {
      sample.translate(gutter - x / density, gutter - y / density)
      sample.scale(1 / density, 1 / density)
      sample.drawRenderNode(scene)
    } finally {
      blur.endRecording()
    }
    val save = canvas.save()
    try {
      canvas.clipRect(0, 0, width, height)
      canvas.scale(density, density)
      canvas.translate(-gutter.toFloat(), -gutter.toFloat())
      canvas.drawRenderNode(blur)
    } finally {
      canvas.restoreToCount(save)
    }
  }
}
