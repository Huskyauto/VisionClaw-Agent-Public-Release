package net.agenticcorporation.visionclaw

import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/**
 * DAT VideoFrame.buffer is I420 (planar Y, then U, then V, tightly packed)
 * when compressVideo=false. Convert to NV21 for YuvImage JPEG encoding,
 * which is what Gemini Live accepts as image/jpeg video input.
 */
object FrameConverter {

    fun i420ToJpeg(buffer: ByteBuffer, width: Int, height: Int, quality: Int = 70): ByteArray? {
        val nv21 = i420ToNv21(buffer, width, height) ?: return null
        val image = YuvImage(nv21, ImageFormat.NV21, width, height, null)
        val out = ByteArrayOutputStream()
        if (!image.compressToJpeg(Rect(0, 0, width, height), quality, out)) return null
        return out.toByteArray()
    }

    fun i420ToBitmap(buffer: ByteBuffer, width: Int, height: Int): Bitmap? {
        val jpeg = i420ToJpeg(buffer, width, height, quality = 60) ?: return null
        return android.graphics.BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)
    }

    /** I420: Y (w*h), U (w*h/4), V (w*h/4). NV21: Y, then interleaved V,U. */
    fun i420ToNv21(buffer: ByteBuffer, width: Int, height: Int): ByteArray? {
        if (width <= 0 || height <= 0 || width % 2 != 0 || height % 2 != 0) return null
        val ySize = width * height
        val uvSize = ySize / 4
        val total = ySize + uvSize * 2
        val src = ByteArray(total)
        val dup = buffer.duplicate()
        dup.position(0)
        if (dup.remaining() < total) return null
        dup.get(src, 0, total)
        val nv21 = ByteArray(total)
        System.arraycopy(src, 0, nv21, 0, ySize)
        var dst = ySize
        for (i in 0 until uvSize) {
            nv21[dst++] = src[ySize + uvSize + i] // V
            nv21[dst++] = src[ySize + i]          // U
        }
        return nv21
    }
}
