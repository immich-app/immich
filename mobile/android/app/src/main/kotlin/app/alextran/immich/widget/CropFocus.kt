package app.alextran.immich.widget

import kotlin.math.abs

/*
 * Chooses the crop window for the photo widget so that faces stay in frame.
 *
 * Every coordinate is normalised to the [0, 1] image space (see
 * FaceResponse.toFace). For the source bitmap and the widget's aspect ratios,
 * visibleFractions() returns how much of the source stays visible per dimension,
 * i.e. the size of the crop window. Only the window's offset is free to choose.
 *
 * The window is placed in four steps, from most to least conservative:
 *   1. Centre the window on the bounding box of all faces. If every face fits,
 *      done.
 *   2. Otherwise retry with only named faces (recognised people), so a random
 *      bystander at the edge does not drag the crop away from the subject.
 *   3. Otherwise pick the window that contains the most face centres by sliding
 *      it along the constrained axis. Ties go to the window closest to the
 *      fallback (all-faces) midpoint.
 *   4. With no faces at all, fall back to a centred crop.
 *
 * cropToFocus() applies the chosen window to the bitmap; the Image composable
 * then scales the cropped bitmap to fill the widget.
 */

data class Face(
  val x1: Float,
  val y1: Float,
  val x2: Float,
  val y2: Float,
  val personName: String?
) {
  val centerX: Float
    get() = (x1 + x2) / 2f
  val centerY: Float
    get() = (y1 + y2) / 2f
  val isNamed: Boolean
    get() = !personName.isNullOrBlank()
}

data class FocusPoint(val x: Float, val y: Float)

data class CropWindow(val left: Float, val top: Float, val width: Float, val height: Float)

private const val EDGE_TOLERANCE = 0.002f

fun visibleFractions(sourceAspect: Float, targetAspect: Float): Pair<Float, Float> {
  if (sourceAspect <= 0f || targetAspect <= 0f) return 1f to 1f
  return if (sourceAspect > targetAspect) {
    (targetAspect / sourceAspect).coerceIn(0f, 1f) to 1f
  } else {
    1f to (sourceAspect / targetAspect).coerceIn(0f, 1f)
  }
}

fun chooseFocusPoint(faces: List<Face>, sourceAspect: Float, targetAspect: Float): FocusPoint? {
  if (faces.isEmpty()) return null
  val (visibleWidth, visibleHeight) = visibleFractions(sourceAspect, targetAspect)
  val allFocus = midpoint(faces)
  if (facesFit(faces, allFocus, visibleWidth, visibleHeight)) return allFocus
  val named = faces.filter { it.isNamed }
  if (named.isNotEmpty()) {
    val namedFocus = midpoint(named)
    if (facesFit(named, namedFocus, visibleWidth, visibleHeight)) return namedFocus
  }
  return densestFocus(faces, visibleWidth, visibleHeight, allFocus)
}

fun cropWindow(sourceAspect: Float, targetAspect: Float, focus: FocusPoint?): CropWindow {
  val (visibleWidth, visibleHeight) = visibleFractions(sourceAspect, targetAspect)
  return cropWindowFor(visibleWidth, visibleHeight, focus ?: FocusPoint(0.5f, 0.5f))
}

private fun midpoint(faces: List<Face>): FocusPoint {
  val left = faces.minOf { it.x1 }
  val right = faces.maxOf { it.x2 }
  val top = faces.minOf { it.y1 }
  val bottom = faces.maxOf { it.y2 }
  return FocusPoint((left + right) / 2f, (top + bottom) / 2f)
}

private fun facesFit(faces: List<Face>, focus: FocusPoint, visibleWidth: Float, visibleHeight: Float): Boolean {
  val window = cropWindowFor(visibleWidth, visibleHeight, focus)
  return faces.all {
    it.x1 >= window.left - EDGE_TOLERANCE &&
      it.x2 <= window.left + window.width + EDGE_TOLERANCE &&
      it.y1 >= window.top - EDGE_TOLERANCE &&
      it.y2 <= window.top + window.height + EDGE_TOLERANCE
  }
}

private fun cropWindowFor(visibleWidth: Float, visibleHeight: Float, focus: FocusPoint): CropWindow {
  val left = (focus.x - visibleWidth / 2f).coerceIn(0f, 1f - visibleWidth)
  val top = (focus.y - visibleHeight / 2f).coerceIn(0f, 1f - visibleHeight)
  return CropWindow(left, top, visibleWidth, visibleHeight)
}

private fun densestFocus(
  faces: List<Face>,
  visibleWidth: Float,
  visibleHeight: Float,
  fallback: FocusPoint
): FocusPoint {
  return when {
    visibleWidth < 1f -> {
      val start = densestWindowStart(faces.map { it.centerX }, visibleWidth, fallback.x)
      FocusPoint(start + visibleWidth / 2f, 0.5f)
    }
    visibleHeight < 1f -> {
      val start = densestWindowStart(faces.map { it.centerY }, visibleHeight, fallback.y)
      FocusPoint(0.5f, start + visibleHeight / 2f)
    }
    else -> fallback
  }
}

private fun densestWindowStart(centers: List<Float>, windowSize: Float, preferredCenter: Float): Float {
  val maxStart = 1f - windowSize
  val candidates = buildSet {
    add(0f)
    add(maxStart)
    centers.forEach { center ->
      add((center - windowSize / 2f).coerceIn(0f, maxStart))
      add(center.coerceIn(0f, maxStart))
      add((center - windowSize).coerceIn(0f, maxStart))
    }
  }
  return candidates.maxWithOrNull { a, b ->
    val countDiff = centers.count { it in a..(a + windowSize) } - centers.count { it in b..(b + windowSize) }
    if (countDiff != 0) {
      countDiff
    } else {
      val aDistance = abs(a + windowSize / 2f - preferredCenter)
      val bDistance = abs(b + windowSize / 2f - preferredCenter)
      bDistance.compareTo(aDistance)
    }
  } ?: 0f
}
