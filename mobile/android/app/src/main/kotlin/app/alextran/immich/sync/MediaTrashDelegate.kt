package app.alextran.immich.sync

import android.app.Activity
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.PluginRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val MAX_QUERY_IDS = 900
private const val FIRST_REQUEST_CODE = 41000
private const val LAST_REQUEST_CODE = 41999

class MediaTrashDelegate(context: Context) : PluginRegistry.ActivityResultListener {
  private val ctx = context.applicationContext
  private var activityBinding: ActivityPluginBinding? = null
  private val pendingResults = mutableMapOf<Int, (Result<Boolean>) -> Unit>()
  private var nextRequestCode = FIRST_REQUEST_CODE

  private fun hasManageMediaPermission(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      MediaStore.canManageMedia(ctx)
    } else {
      false
    }
  }

  fun moveToTrash(mediaIds: List<String>, callback: (Result<List<String>>) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      callback(Result.failure(FlutterError("TRASH_UNSUPPORTED", "Trash requires Android 11 or newer", null)))
      return
    }

    CoroutineScope(Dispatchers.IO).launch {
      val uris = try {
        findContentUris(mediaIds)
      } catch (e: Exception) {
        callback(Result.failure(e))
        return@launch
      }

      withContext(Dispatchers.Main) {
        requestTrash(uris, true) { result ->
          callback(result.map { moved -> if (moved) mediaIds else emptyList() })
        }
      }
    }
  }

  fun restoreFromTrashById(mediaId: String, type: Long, callback: (Result<Boolean>) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !hasManageMediaPermission()) {
      callback(Result.failure(FlutterError("PERMISSION_DENIED", "Media permission required", null)))
      return
    }

    val id = mediaId.toLongOrNull()
    if (id == null) {
      callback(Result.failure(FlutterError("INVALID_ID", "The file id is not a valid number: $mediaId", null)))
      return
    }

    if (!isInTrash(id)) {
      callback(Result.failure(FlutterError("TRASH_NOT_FOUND", "Item with id=$id not found in trash", null)))
      return
    }

    requestTrash(listOf(ContentUris.withAppendedId(contentUriForType(type.toInt()), id)), false, callback)
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun requestTrash(contentUris: List<Uri>, trashed: Boolean, callback: (Result<Boolean>) -> Unit) {
    val activity = activityBinding?.activity
    if (activity == null) {
      callback(Result.failure(FlutterError("NO_ACTIVITY", "Activity not available", null)))
      return
    }

    val requestCode = takeRequestCode()
    try {
      val pendingIntent = MediaStore.createTrashRequest(ctx.contentResolver, contentUris, trashed)
      pendingResults[requestCode] = callback
      activity.startIntentSenderForResult(
        pendingIntent.intentSender,
        requestCode,
        null,
        0,
        0,
        0,
      )
    } catch (e: Exception) {
      pendingResults.remove(requestCode)
      callback(
        Result.failure(
          FlutterError("TRASH_ERROR", "Error creating or starting trash request", e.toString())
        )
      )
    }
  }

  private fun takeRequestCode(): Int {
    val requestCode = nextRequestCode
    nextRequestCode = if (requestCode == LAST_REQUEST_CODE) FIRST_REQUEST_CODE else requestCode + 1
    return requestCode
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun findContentUris(mediaIds: List<String>): List<Uri> {
    val urisById = mediaIds.distinct().chunked(MAX_QUERY_IDS).flatMap(::queryContentUris).toMap()
    return mediaIds.distinct().map { id ->
      urisById[id] ?: throw FlutterError("ASSET_NOT_FOUND", "Item with id=$id not found", null)
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun queryContentUris(mediaIds: List<String>): List<Pair<String, Uri>> {
    val args = Bundle().apply {
      putString(
        ContentResolver.QUERY_ARG_SQL_SELECTION,
        "${MediaStore.Files.FileColumns._ID} IN (${mediaIds.joinToString(",") { "?" }})",
      )
      putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, mediaIds.toTypedArray())
      putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE)
    }
    val projection = arrayOf(MediaStore.Files.FileColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE)
    val filesUri = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
    val cursor = ctx.contentResolver.query(filesUri, projection, args, null)
      ?: error("MediaStore asset query failed")
    return cursor.use {
      val idColumn = it.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID)
      val mediaTypeColumn = it.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
      buildList {
        while (it.moveToNext()) {
          val id = it.getLong(idColumn)
          val contentUri = contentUriForMediaType(it.getInt(mediaTypeColumn))
          add(id.toString() to ContentUris.withAppendedId(contentUri, id))
        }
      }
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun isInTrash(id: Long): Boolean {
    val filesUri = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
    val args = Bundle().apply {
      putString(ContentResolver.QUERY_ARG_SQL_SELECTION, "${MediaStore.Files.FileColumns._ID}=?")
      putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, arrayOf(id.toString()))
      putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_ONLY)
      putInt(ContentResolver.QUERY_ARG_LIMIT, 1)
    }
    return ctx.contentResolver.query(filesUri, arrayOf(MediaStore.Files.FileColumns._ID), args, null)
      ?.use { it.moveToFirst() } == true
  }

  private fun contentUriForType(type: Int): Uri =
    when (type) {
      // Same order as AssetType from Dart.
      1 -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      2 -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      3 -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
      else -> MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
    }

  private fun contentUriForMediaType(mediaType: Int): Uri =
    when (mediaType) {
      MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
      MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
      MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
      else -> MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
    }

  fun onAttachedToActivity(binding: ActivityPluginBinding) {
    activityBinding = binding
    binding.addActivityResultListener(this)
  }

  fun onDetachedFromActivity() {
    failPending("ACTIVITY_DETACHED", "Activity detached before trash result")
    activityBinding?.removeActivityResultListener(this)
    activityBinding = null
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    val callback = pendingResults.remove(requestCode) ?: return false
    callback(Result.success(resultCode == Activity.RESULT_OK))
    return true
  }

  private fun failPending(code: String, message: String) {
    val callbacks = pendingResults.values.toList()
    pendingResults.clear()
    callbacks.forEach { it(Result.failure(FlutterError(code, message, null))) }
  }
}
