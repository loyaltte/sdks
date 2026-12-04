package docs

import android.app.Application
import com.loyaltte.sdk.Loyaltte
import com.loyaltte.sdk.LoyaltteConfig

// region init
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Loyaltte.init(
            this,
            LoyaltteConfig(
                publishableKey = "lak_…", // safe to ship
                baseUrl = "https://api.loyaltte.com",
                debug = true, // logs to Logcat
            ),
        )
    }
}
// endregion
