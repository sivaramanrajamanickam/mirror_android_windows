package app.teachlink.drive

import android.accounts.Account
import android.content.Context
import android.content.Intent
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

/**
 * Google sign-in for Drive using Google Play services' Authorization API.
 * Full Drive scope is needed so files you add to the TeachLink Drive folder from the PC are seen too.
 * The app only ever touches the "TeachLink" folder.
 */
object GoogleAuth {
    private val scopes = listOf(Scope("https://www.googleapis.com/auth/drive"), Scope("email"))

    fun request(email: String?): AuthorizationRequest =
        AuthorizationRequest.builder()
            .setRequestedScopes(scopes)
            .apply { if (!email.isNullOrBlank() && '@' in email) setAccount(Account(email, "com.google")) }
            .build()

    /** May come back needing you (hasResolution) the first time; the UI then shows Google's consent screen. */
    suspend fun authorize(context: Context, email: String?): AuthorizationResult =
        Identity.getAuthorizationClient(context).authorize(request(email)).await()

    fun resultFromIntent(context: Context, data: Intent?): AuthorizationResult =
        Identity.getAuthorizationClient(context).getAuthorizationResultFromIntent(data)

    suspend fun clearToken(context: Context, token: String) = withContext(Dispatchers.IO) {
        runCatching { GoogleAuthUtil.clearToken(context, token) }
    }

    @Suppress("DEPRECATION")
    fun emailOf(result: AuthorizationResult): String? =
        runCatching { result.toGoogleSignInAccount()?.email }.getOrNull()
}
