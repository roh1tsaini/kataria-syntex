# Keep kotlinx.serialization generated serializers for DTOs.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.katariasyntex.bizapp.native.**$$serializer { *; }
-keepclassmembers class com.katariasyntex.bizapp.native.** {
    *** Companion;
}
-keepclasseswithmembers class com.katariasyntex.bizapp.native.** {
    kotlinx.serialization.KSerializer serializer(...);
}
