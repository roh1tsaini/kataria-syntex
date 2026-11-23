# Capacitor discovers plugins and their methods through annotations and reflection.
-keepattributes *Annotation*
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.katariasyntex.bizapp.MainActivity { *; }
-keep class com.katariasyntex.bizapp.** extends com.getcapacitor.Plugin { *; }
-keep class com.katariasyntex.bizapp.BuildConfig { *; }
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
