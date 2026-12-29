// The only C++ of the host. It holds all of webview, and builds as C++11 to C++20.
#define WEBVIEW_STATIC
#include "webview/webview.h"

#include "window.h"

#include <cstdio>
#include <exception>

namespace {

#if defined(_WIN32)
const char HINT[] = "The WebView2 runtime may be missing: https://developer.microsoft.com/microsoft-edge/webview2/";
#elif defined(__APPLE__)
const char HINT[] = "Windows can only be opened on the first thread of a program";
#else
const char HINT[] = "There may be no screen, such as in a remote session: look at DISPLAY and WAYLAND_DISPLAY";
#endif

// Makes public what webview keeps for itself.
class game_view : public webview::webview {
public:
  using webview::webview::webview;
  void settle() { deplete_run_loop_event_queue(); }
};

} // namespace

extern "C" void *window_open(int dev_tools, void *parent, char *error, size_t error_size) {
  const char *reason = "";
  std::string text;
  try {
    // webview's C functions expect a pointer to this class.
    return static_cast<webview::webview *>(new game_view{dev_tools != 0, parent});
  } catch (const webview::exception &failed) {
    text = failed.error().message();
    reason = text.c_str();
  } catch (const std::exception &failed) {
    text = failed.what();
    reason = text.c_str();
  } catch (...) {
  }
  std::snprintf(error, error_size, "The web view did not open%s%s%s. %s", *reason ? " (" : "", reason, *reason ? ")" : "", HINT);
  return nullptr;
}

extern "C" void window_settle(void *view) { static_cast<game_view *>(static_cast<webview::webview *>(view))->settle(); }

extern "C" void window_fit(void *view, int width, int height) {
#if defined(_WIN32)
  auto widget = static_cast<HWND>(webview_get_native_handle(view, WEBVIEW_NATIVE_HANDLE_KIND_UI_WIDGET));
  if (widget == nullptr) return;
  RECT inside{};
  GetClientRect(GetParent(widget), &inside);
  auto dpi = webview::detail::get_window_dpi(widget);
  auto size = webview::detail::scale_size(width, height, webview::detail::get_default_window_dpi(), dpi);
  MoveWindow(widget, 0, 0, width > 0 ? size.cx : inside.right, height > 0 ? size.cy : inside.bottom, TRUE);
#elif defined(__APPLE__)
  // It is the content of the window from the start, and follows its size.
  (void)view, (void)width, (void)height;
#else
  // With GTK, webview only adds itself to the window when it gets a size. This one changes nothing.
  (void)width, (void)height;
  webview_set_size(view, 1, 1, WEBVIEW_HINT_MIN);
#endif
}
