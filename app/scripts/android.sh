#!/bin/sh
# Builds an Android app you can install directly: dist-apps/Linewright.apk
# Needs the Android SDK (platform 36), an NDK and Java 17 or 21: set ANDROID_HOME, NDK_HOME and JAVA_HOME.
set -e
cd "$(dirname "$0")/.."
g=src-tauri/gen/android
[ -d $g ] || npx tauri android init --ci
main=$g/app/src/main
# The page has no say over what the keyboard and camera notch cover, so the window makes room for them.
cat > $main/java/app/linewright/notes/MainActivity.kt <<'K'
package app.linewright.notes

import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { v, insets ->
      val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(i.left, i.top, i.right, i.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
K
# A new Android project comes with Tauri's logo, so ours goes over it.
cp -R src-tauri/icons/android/. $main/res/; [ -f $main/res/mipmap-anydpi-v26/ic_launcher.xml ]
# Notes may go in the phone's own backup. The GitHub sign-in may not.
mkdir -p $main/res/xml
echo '<?xml version="1.0" encoding="utf-8"?><full-backup-content><exclude domain="root" path="state"/></full-backup-content>' > $main/res/xml/backup.xml
echo '<?xml version="1.0" encoding="utf-8"?><data-extraction-rules><cloud-backup><exclude domain="root" path="state"/></cloud-backup><device-transfer><exclude domain="root" path="state"/></device-transfer></data-extraction-rules>' > $main/res/xml/extraction.xml
grep -q fullBackupContent $main/AndroidManifest.xml || perl -pi -e 's|<application|<application\n        android:fullBackupContent="\@xml/backup"\n        android:dataExtractionRules="\@xml/extraction"|' $main/AndroidManifest.xml
perl -pi -e 's/(compileSdk|targetSdk) = \d+/$1 = 36/' $g/app/build.gradle.kts
# Signed with this computer's test key, which is enough to install it yourself but not for the Play Store.
grep -q 'getByName("debug") //' $g/app/build.gradle.kts || perl -0pi -e 's/(getByName\("release"\) \{)/$1\n            signingConfig = signingConfigs.getByName("debug") \/\/ test key/' $g/app/build.gradle.kts
npx tauri android build --apk --target aarch64 --ci "$@"
mkdir -p dist-apps && cp $(find $g/app/build/outputs/apk -name '*release*.apk' | head -1) dist-apps/Linewright.apk
