package expo.modules.securemessaging

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SecureMessagingModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("SecureMessaging")
        Constant("available") { false }
    }
}
