package app.alextran.immich.widget

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import kotlin.math.roundToInt

fun loadScaledBitmap(file: File, reqWidth: Int, reqHeight: Int): Bitmap? {
  val options = BitmapFactory.Options().apply {
    inJustDecodeBounds = true
  }
  BitmapFactory.decodeFile(file.absolutePath, options)

  options.inSampleSize = calculateInSampleSize(options, reqWidth, reqHeight)
  options.inJustDecodeBounds = false

  return BitmapFactory.decodeFile(file.absolutePath, options)
}

fun calculateInSampleSize(options: BitmapFactory.Options, reqWidth: Int, reqHeight: Int): Int {
  val (height: Int, width: Int) = options.run { outHeight to outWidth }
  var inSampleSize = 1

  if (height > reqHeight || width > reqWidth) {
    val halfHeight: Int = height / 2
    val halfWidth: Int = width / 2

    while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
      inSampleSize *= 2
    }
  }

  return inSampleSize
}

fun cropToFocus(bitmap: Bitmap, targetAspect: Float, faces: List<Face>): Bitmap {
  if (bitmap.width <= 0 || bitmap.height <= 0 || targetAspect <= 0f) return bitmap
  val sourceAspect = bitmap.width.toFloat() / bitmap.height
  val focus = chooseFocusPoint(faces, sourceAspect, targetAspect)
  val window = cropWindow(sourceAspect, targetAspect, focus)
  val width = (window.width * bitmap.width).roundToInt().coerceIn(1, bitmap.width)
  val height = (window.height * bitmap.height).roundToInt().coerceIn(1, bitmap.height)
  val left = (window.left * bitmap.width).roundToInt().coerceIn(0, bitmap.width - width)
  val top = (window.top * bitmap.height).roundToInt().coerceIn(0, bitmap.height - height)
  if (left == 0 && top == 0 && width == bitmap.width && height == bitmap.height) return bitmap
  return Bitmap.createBitmap(bitmap, left, top, width, height)
}
