const fs = require('fs');
const path = require('path');

// 1. Patch PermissionsService.kt in expo-modules-core (Kotlin compiler null safety error)
const permissionsFile = path.join(__dirname, '../node_modules/expo-modules-core/android/src/main/java/expo/modules/adapters/react/permissions/PermissionsService.kt');
if (fs.existsSync(permissionsFile)) {
    try {
        let content = fs.readFileSync(permissionsFile, 'utf8');
        const target = 'return requestedPermissions.contains(permission)';
        const replacement = 'return requestedPermissions?.contains(permission) == true';

        if (content.includes(target)) {
            content = content.replace(target, replacement);
            fs.writeFileSync(permissionsFile, content, 'utf8');
            console.log('[PATCH] PermissionsService.kt successfully patched for Kotlin null safety!');
        } else if (content.includes(replacement)) {
            console.log('[PATCH] PermissionsService.kt is already patched.');
        } else {
            console.warn('[PATCH WARNING] Target pattern not found in PermissionsService.kt.');
        }
    } catch (err) {
        console.error('[PATCH ERROR] Failed to patch PermissionsService.kt:', err.message);
    }
} else {
    console.error('[PATCH ERROR] PermissionsService.kt does not exist.');
}

// 2. Patch ScreenStack.kt in react-native-screens (java.util.List.removeLast NoSuchMethodError crash on Android <= 13)
const screenStackFile = path.join(__dirname, '../node_modules/react-native-screens/android/src/main/java/com/swmansion/rnscreens/ScreenStack.kt');
if (fs.existsSync(screenStackFile)) {
    try {
        let content = fs.readFileSync(screenStackFile, 'utf8');
        const target = 'if (drawingOpPool.isEmpty()) DrawingOp() else drawingOpPool.removeLast()';
        const replacement = 'if (drawingOpPool.isEmpty()) DrawingOp() else drawingOpPool.removeAt(drawingOpPool.size - 1)';

        if (content.includes(target)) {
            content = content.replace(target, replacement);
            fs.writeFileSync(screenStackFile, content, 'utf8');
            console.log('[PATCH] ScreenStack.kt successfully patched to prevent removeLast() crash!');
        } else if (content.includes(replacement)) {
            console.log('[PATCH] ScreenStack.kt is already patched.');
        } else {
            console.warn('[PATCH WARNING] Target pattern not found in ScreenStack.kt.');
        }
    } catch (err) {
        console.error('[PATCH ERROR] Failed to patch ScreenStack.kt:', err.message);
    }
} else {
    console.error('[PATCH ERROR] ScreenStack.kt does not exist.');
}

// 3. Patch AVManager.java in expo-av (NullPointerException in installJSIBindings when jsCallInvokerHolder / mModuleRegistry / mHybridData is null)
const avManagerFile = path.join(__dirname, '../node_modules/expo-av/android/src/main/java/expo/modules/av/AVManager.java');
if (fs.existsSync(avManagerFile)) {
    try {
        let content = fs.readFileSync(avManagerFile, 'utf8');
        const target = `      uiManager.runOnClientCodeQueueThread(() -> {
        final JavaScriptContextProvider jsContextProvider = mModuleRegistry.getModule(JavaScriptContextProvider.class);
        final long jsContextRef = jsContextProvider.getJavaScriptContextRef();
        if (jsContextRef != 0) {
          installJSIBindings(jsContextRef, jsContextProvider.getJSCallInvokerHolder());
        }
      });`;
        const replacement = `      uiManager.runOnClientCodeQueueThread(() -> {
        try {
          if (mModuleRegistry == null || mHybridData == null) {
            return;
          }
          final JavaScriptContextProvider jsContextProvider = mModuleRegistry.getModule(JavaScriptContextProvider.class);
          if (jsContextProvider == null) {
            return;
          }
          final long jsContextRef = jsContextProvider.getJavaScriptContextRef();
          final CallInvokerHolderImpl jsCallInvokerHolder = jsContextProvider.getJSCallInvokerHolder();
          if (jsContextRef != 0 && jsCallInvokerHolder != null) {
            installJSIBindings(jsContextRef, jsCallInvokerHolder);
          }
        } catch (Throwable ignored) {
          // Guard against race condition during ReactContext teardown / re-init
        }
      });`;

        const normalizedContent = content.replace(/\r\n/g, '\n');
        if (normalizedContent.includes(target)) {
            const patched = normalizedContent.replace(target, replacement);
            fs.writeFileSync(avManagerFile, patched, 'utf8');
            console.log('[PATCH] AVManager.java successfully patched for installJSIBindings NPE!');
        } else if (normalizedContent.includes('final CallInvokerHolderImpl jsCallInvokerHolder = jsContextProvider.getJSCallInvokerHolder();')) {
            console.log('[PATCH] AVManager.java is already patched.');
        } else {
            console.warn('[PATCH WARNING] Target pattern not found in AVManager.java.');
        }
    } catch (err) {
        console.error('[PATCH ERROR] Failed to patch AVManager.java:', err.message);
    }
} else {
    console.error('[PATCH ERROR] AVManager.java does not exist.');
}
