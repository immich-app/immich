package app.alextran.immich.widget.model

import android.graphics.Bitmap
import androidx.datastore.preferences.core.*
import app.alextran.immich.widget.Face
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken

// MARK: Immich Entities

enum class AssetType {
  IMAGE, VIDEO, AUDIO, OTHER
}

data class Asset(
  val id: String,
  val type: AssetType,
)

data class SearchFilters(
  var type: AssetType = AssetType.IMAGE,
  val size: Int = 1,
  var albumIds: List<String> = listOf(),
  var isFavorite: Boolean? = null
)

data class MemoryResult(
  val id: String,
  var assets: List<Asset>,
  val type: String,
  val data: MemoryData
) {
  data class MemoryData(val year: Int)
}

data class Album(
  val id: String,
  val albumName: String
)

data class FacePerson(
  val name: String? = null
)

data class FaceResponse(
  val imageWidth: Int,
  val imageHeight: Int,
  val boundingBoxX1: Int,
  val boundingBoxX2: Int,
  val boundingBoxY1: Int,
  val boundingBoxY2: Int,
  val person: FacePerson? = null
)

// MARK: Widget Specific

enum class WidgetType {
  RANDOM, MEMORIES;
}

enum class WidgetState {
  LOADING, SUCCESS, LOG_IN;
}

enum class WidgetConfigState {
  LOADING, SUCCESS, LOG_IN, NO_CONNECTION
}

data class WidgetEntry (
  val image: Bitmap,
  val subtitle: String?,
  val deeplink: String?,
  val faces: List<Face>
)

data class ServerConfig(
  val serverEndpoint: String,
  val sessionKey: String,
  val customHeaders: Map<String, String>
)

// MARK: Widget State Keys
val kImageUUID = stringPreferencesKey("uuid")
val kSubtitleText = stringPreferencesKey("subtitle")
val kNow = longPreferencesKey("now")
val kWidgetState = stringPreferencesKey("state")
val kSelectedAlbum = stringPreferencesKey("albumID")
val kSelectedAlbumName = stringPreferencesKey("albumName")
val kShowAlbumName = booleanPreferencesKey("showAlbumName")
val kDeeplinkURL = stringPreferencesKey("deeplink")
val kImageFaces = stringPreferencesKey("faces")
val kFocusOnFaces = booleanPreferencesKey("focusOnFaces")

const val kWorkerWidgetType = "widgetType"
const val kWorkerWidgetID = "widgetId"
const val kTriggeredFromApp = "triggeredFromApp"

fun imageFilename(id: String): String {
  return "widget_image_$id.jpg"
}

fun assetDeeplink(asset: Asset): String {
  return "immich://asset?id=${asset.id}"
}

fun FaceResponse.toFace(): Face? {
  if (imageWidth <= 0 || imageHeight <= 0) return null
  val x1 = (boundingBoxX1.toFloat() / imageWidth).coerceIn(0f, 1f)
  val x2 = (boundingBoxX2.toFloat() / imageWidth).coerceIn(0f, 1f)
  val y1 = (boundingBoxY1.toFloat() / imageHeight).coerceIn(0f, 1f)
  val y2 = (boundingBoxY2.toFloat() / imageHeight).coerceIn(0f, 1f)
  if (x2 <= x1 || y2 <= y1) return null
  return Face(x1, y1, x2, y2, person?.name?.takeIf { it.isNotBlank() })
}

private val faceListType = object : TypeToken<List<Face>>() {}.type

fun encodeFaces(faces: List<Face>): String = Gson().toJson(faces)

fun decodeFaces(json: String?): List<Face> {
  if (json.isNullOrBlank()) return emptyList()
  return try {
    Gson().fromJson<List<Face>>(json, faceListType).orEmpty().filterNotNull()
  } catch (e: Exception) {
    emptyList()
  }
}
