# Capacitor discovers plugins through @CapacitorPlugin and calls their
# @PluginMethod / @PermissionCallback / @ActivityCallback methods by
# reflection. Capacitor's own consumer rules already keep every annotated
# plugin class and those methods (see
# @capacitor/android/capacitor/proguard-rules.pro), so the blanket
# `-keep class com.getcapacitor.**` / `com.capacitorjs.**` rules only kept
# framework internals nothing looks up by name, which added extra DEX and mapping work.
-keepattributes *Annotation*, Signature

# Our plugins are resolved by name from the bridge (MainActivity registers the
# classes, the bridge invokes the methods reflectively).
-keep class com.katariasyntex.threads.*Plugin { *; }
-keepclassmembers class com.katariasyntex.threads.** {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Android instantiates the activity from the manifest.
-keep class com.katariasyntex.threads.MainActivity { *; }
