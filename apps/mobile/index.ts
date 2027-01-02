// Android can start JavaScript for a worker without ever mounting the router.
import "./src/lib/lifecycle/mobile-performance";
import "./src/features/feed/state/background-task";
import "./src/features/notifications/lib/message-task";
import "expo-router/entry";
