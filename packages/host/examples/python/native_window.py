"""Shows an exported game in a native window, with the C library: any language can load it like this.

    python3 native_window.py <libtriangle-host.so, .dylib or .dll> <folder of an exported game>
"""

import sys
from ctypes import CDLL, CFUNCTYPE, POINTER, Structure, byref, c_char_p, c_int32, c_uint32, c_void_p, sizeof

OnEvent = CFUNCTYPE(None, c_void_p, c_int32, c_char_p, c_char_p)
LOADED, MESSAGE, ERROR = 2, 3, 5


class Options(Structure):
    """triangle_host_options in triangle_host.h."""

    _fields_ = [
        ('size', c_uint32), ('flags', c_uint32), ('folder', c_char_p), ('read', c_void_p), ('on_event', OnEvent),
        ('user', c_void_p), ('title', c_char_p), ('id', c_char_p), ('state', c_char_p), ('renderer', c_char_p),
        ('width', c_int32), ('height', c_int32), ('window', c_void_p),
    ]


@OnEvent
def on_event(user, event, name, data):
    if event == LOADED:
        print(name.decode(), 'is loaded:', data.decode(), flush=True)
    elif event in (MESSAGE, ERROR):
        print(name.decode(), data.decode(), flush=True)


library = CDLL(sys.argv[1])
library.triangle_host_error.restype = c_char_p
library.triangle_host_open.argtypes = [POINTER(Options), POINTER(c_void_p)]
library.triangle_host_run.argtypes = library.triangle_host_free.argtypes = [c_void_p]

options = Options(
    size=sizeof(Options), folder=sys.argv[2].encode(), on_event=on_event, id=b'triangle.example.python', state=b'{"player": "Python"}'
)
host = c_void_p()
if library.triangle_host_open(byref(options), byref(host)) or library.triangle_host_run(host):
    sys.exit(library.triangle_host_error().decode())
library.triangle_host_free(host)
