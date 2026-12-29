// Package triangle runs an exported Triangle game in a native window, and lets the game and a Go
// program talk to each other.
//
//	host, err := triangle.Open(triangle.Options{
//		Folder: "build/web",
//		OnMessage: func(name string, data json.RawMessage) { log.Println(name, string(data)) },
//	})
//	if err != nil {
//		log.Fatal(err)
//	}
//	defer host.Free()
//	err = host.Run()
//
// Call Open, Run and Free in the main goroutine, which the package keeps on the first thread of the
// program, as macOS demands. All other methods can be called from any goroutine. The functions in
// Options are called while Run runs, on its goroutine, except for reading Files.
//
// It needs cgo and a C++ compiler. On Linux it needs the packages of GTK 3 and WebKitGTK 4.1 for
// developers. On Windows, run "go run triangle-host/go/webview2" once before the first build.
package triangle

/*
#cgo CFLAGS: -std=c17 -DTRIANGLE_HOST_STATIC -I${SRCDIR}/../include -I${SRCDIR}/../third_party/webview/core/include
#cgo CXXFLAGS: -std=c++20 -DTRIANGLE_HOST_STATIC -I${SRCDIR}/../include -I${SRCDIR}/../third_party/webview/core/include
#cgo linux pkg-config: gtk+-3.0 webkit2gtk-4.1
#cgo linux LDFLAGS: -ldl -lpthread
#cgo darwin LDFLAGS: -framework WebKit -ldl
#cgo windows CXXFLAGS: -I${SRCDIR}/../third_party/webview/compatibility/mingw/include -I${SRCDIR}/../third_party/webview2
#cgo windows LDFLAGS: -static -ladvapi32 -lole32 -lshell32 -lshlwapi -luser32 -lversion -lws2_32
#include <stdlib.h>
#include "bridge.h"
*/
import "C"

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"runtime"
	"runtime/cgo"
	"sync"
	"unsafe"
)

func init() {
	runtime.LockOSThread()
}

// Errors to compare with errors.Is.
var (
	// ErrArgument is a value that makes no sense, such as a state that is no JSON object.
	ErrArgument = errors.New("wrong argument")
	// ErrNoGame means that there is no index.html.
	ErrNoGame = errors.New("no exported game")
	// ErrNoWebView means that the system has no web view, or no screen to show one on.
	ErrNoWebView = errors.New("no web view")
	// ErrSystem means that the system refused something, such as memory.
	ErrSystem = errors.New("the system refused")
	// ErrClosed means that the window is closed.
	ErrClosed = errors.New("window closed")
)

// Info is about a game that is loaded.
type Info struct {
	Name string
	// From the project settings.
	Version string `json:"version"`
	// "webgpu" or "webgl2".
	Renderer string `json:"renderer"`
}

// GameError is something that went wrong in the game, such as an error in a script.
type GameError struct {
	Message string `json:"message"`
	// There will be no game: it could not start.
	Fatal bool `json:"fatal"`
}

func (e GameError) Error() string { return e.Message }

// Options say what to open. Either Folder or Files is needed.
type Options struct {
	// Folder has the exported game.
	Folder string
	// Files has the exported game, for example from the embed package. It is read on other goroutines.
	Files fs.FS

	// Title of the window. The default is the name of the game.
	Title string
	// ID keeps saved games together, so never change it: "com.example.my-game". The default is Title.
	// Two programs that run at once need different ones.
	ID string
	// State is what Game.state begins with: a map or struct that becomes a JSON object.
	State any
	// Renderer is "webgpu", "webgl2" or "auto". The default is the game's own setting.
	Renderer string
	// Width and Height are of the inside of the window. The default is 1280 x 720.
	Width, Height int
	// Paused shows the first picture and waits for Host.Start.
	Paused bool
	// FixedSize means that the user can't change the size of the window.
	FixedSize bool
	// DevTools allows the web view's tools for developers, with a right click.
	DevTools bool
	// Window is a native window of yours that shows the game: an HWND, GtkWindow* or NSWindow*. Your
	// program then runs the event loop, and doesn't call Run.
	Window unsafe.Pointer

	// OnMessage hears what scripts send with Host.send(name, data).
	OnMessage func(name string, data json.RawMessage)
	// OnLoaded is called when the game is there.
	OnLoaded func(Info)
	// OnProgress hears how much is loaded, from 0 to 1.
	OnProgress func(float64)
	// OnError hears errors in the game. By default they are logged.
	OnError func(GameError)
}

// Host is a window with a game in it.
type Host struct {
	options Options
	handle  cgo.Handle

	mutex sync.Mutex
	// Null once it is freed.
	c *C.triangle_host
	// Who waits for the state of the game, in the order of asking.
	waiting []func(json.RawMessage)
}

// check turns a result into an error. The text of an error belongs to a thread, so call stays on one.
func check(call func() C.int32_t) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	code := call()
	if code == C.TRIANGLE_OK {
		return nil
	}
	kind := ErrSystem
	switch code {
	case C.TRIANGLE_ERROR_ARGUMENT:
		kind = ErrArgument
	case C.TRIANGLE_ERROR_NO_GAME:
		kind = ErrNoGame
	case C.TRIANGLE_ERROR_NO_WEB_VIEW:
		kind = ErrNoWebView
	case C.TRIANGLE_ERROR_CLOSED:
		kind = ErrClosed
	}
	return fmt.Errorf("triangle: %w: %s", kind, C.GoString(C.triangle_host_error()))
}

// texts are C copies of Go's texts, to be freed together.
type texts []unsafe.Pointer

func (t *texts) add(text string) *C.char {
	if text == "" {
		return nil
	}
	return t.addEven(text)
}

func (t *texts) addEven(text string) *C.char {
	c := C.CString(text)
	*t = append(*t, unsafe.Pointer(c))
	return c
}

func (t texts) free() {
	for _, each := range t {
		C.free(each)
	}
}

// Open opens a window and begins to load the game.
func Open(options Options) (*Host, error) {
	var strings texts
	defer strings.free()
	c := C.triangle_host_options{
		folder:   strings.add(options.Folder),
		title:    strings.add(options.Title),
		id:       strings.add(options.ID),
		renderer: strings.add(options.Renderer),
		width:    C.int32_t(options.Width),
		height:   C.int32_t(options.Height),
		window:   options.Window,
	}
	if options.State != nil {
		state, err := json.Marshal(options.State)
		if err != nil {
			return nil, fmt.Errorf("triangle: %w: State: %w", ErrArgument, err)
		}
		c.state = strings.add(string(state))
	}
	if options.Paused {
		c.flags |= C.TRIANGLE_FLAG_PAUSED
	}
	if options.FixedSize {
		c.flags |= C.TRIANGLE_FLAG_FIXED_SIZE
	}
	if options.DevTools {
		c.flags |= C.TRIANGLE_FLAG_DEV_TOOLS
	}
	readsFiles := C.int(0)
	if options.Files != nil {
		readsFiles = 1
	}
	host := &Host{options: options}
	host.handle = cgo.NewHandle(host)
	err := check(func() C.int32_t { return C.triangle_go_open(&c, C.uintptr_t(host.handle), readsFiles, &host.c) })
	if err != nil {
		host.handle.Delete()
		return nil, err
	}
	return host, nil
}

// call runs a function of the library, unless the host is freed.
func (h *Host) call(run func(c *C.triangle_host) C.int32_t) error {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	if h.c == nil {
		return fmt.Errorf("triangle: %w", ErrClosed)
	}
	return check(func() C.int32_t { return run(h.c) })
}

// Run runs the event loop until the window is closed.
func (h *Host) Run() error {
	h.mutex.Lock()
	c := h.c
	h.mutex.Unlock()
	if c == nil {
		return fmt.Errorf("triangle: %w", ErrClosed)
	}
	return check(func() C.int32_t { return C.triangle_host_run(c) })
}

// Close closes the window, so that Run returns.
func (h *Host) Close() error {
	return h.call(func(c *C.triangle_host) C.int32_t { return C.triangle_host_close(c) })
}

// Free frees everything. It can be called twice, but not in a function of Options.
func (h *Host) Free() {
	h.mutex.Lock()
	c := h.c
	h.c = nil
	h.mutex.Unlock()
	if c != nil {
		C.triangle_host_free(c)
		h.handle.Delete()
	}
}

// Start lets the game begin or go on. Like the methods below, it can be called right after Open: the
// game does it once it is loaded.
func (h *Host) Start() error {
	return h.call(func(c *C.triangle_host) C.int32_t { return C.triangle_host_start(c) })
}

// Pause stops time and sound. The picture stays.
func (h *Host) Pause() error {
	return h.call(func(c *C.triangle_host) C.int32_t { return C.triangle_host_pause(c) })
}

// Restart begins again with the first scene.
func (h *Host) Restart() error {
	return h.call(func(c *C.triangle_host) C.int32_t { return C.triangle_host_restart(c) })
}

// Send sends a message to the scripts, which hear it with Host.on(name, …). Data becomes JSON.
func (h *Host) Send(name string, data any) error {
	return h.withJSON(data, func(c *C.triangle_host, text *C.char, strings *texts) C.int32_t {
		return C.triangle_host_send(c, strings.addEven(name), text)
	})
}

// SetState puts the fields of a map or struct into Game.state, beside what it has.
func (h *Host) SetState(state any) error {
	return h.withJSON(state, func(c *C.triangle_host, text *C.char, _ *texts) C.int32_t {
		return C.triangle_host_set_state(c, text)
	})
}

func (h *Host) withJSON(value any, run func(c *C.triangle_host, text *C.char, strings *texts) C.int32_t) error {
	data, err := json.Marshal(value)
	if err != nil {
		return fmt.Errorf("triangle: %w: %w", ErrArgument, err)
	}
	var strings texts
	defer strings.free()
	text := strings.add(string(data))
	return h.call(func(c *C.triangle_host) C.int32_t { return run(c, text, &strings) })
}

// GetState asks for Game.state. The answer comes later, on the goroutine of Run.
func (h *Host) GetState(answer func(state json.RawMessage)) error {
	return h.call(func(c *C.triangle_host) C.int32_t {
		code := C.triangle_host_get_state(c)
		if code == C.TRIANGLE_OK {
			h.waiting = append(h.waiting, answer)
		}
		return code
	})
}

// Resize changes the size of the inside of the window. With a window of your own it is only needed on
// Windows, for the size of the game in it.
func (h *Host) Resize(width, height int) error {
	return h.call(func(c *C.triangle_host) C.int32_t {
		return C.triangle_host_resize(c, C.int32_t(width), C.int32_t(height))
	})
}

// SetTitle changes the title of the window.
func (h *Host) SetTitle(title string) error {
	var strings texts
	defer strings.free()
	return h.call(func(c *C.triangle_host) C.int32_t { return C.triangle_host_set_title(c, strings.addEven(title)) })
}

// Window is the native window: an HWND, GtkWindow* or NSWindow*. It is nil once the window is closed.
// Only for the goroutine of Run.
func (h *Host) Window() unsafe.Pointer {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	return C.triangle_host_window(h.c)
}

func (h *Host) tell(event int, name string, data []byte) {
	o := h.options
	switch event {
	case C.TRIANGLE_EVENT_PROGRESS:
		var done float64
		if o.OnProgress != nil && json.Unmarshal(data, &done) == nil {
			o.OnProgress(done)
		}
	case C.TRIANGLE_EVENT_LOADED:
		info := Info{Name: name}
		if o.OnLoaded != nil && json.Unmarshal(data, &info) == nil {
			o.OnLoaded(info)
		}
	case C.TRIANGLE_EVENT_MESSAGE:
		if o.OnMessage != nil {
			o.OnMessage(name, data)
		}
	case C.TRIANGLE_EVENT_STATE:
		h.mutex.Lock()
		var answer func(json.RawMessage)
		if len(h.waiting) > 0 {
			answer, h.waiting = h.waiting[0], h.waiting[1:]
		}
		h.mutex.Unlock()
		if answer != nil {
			answer(data)
		}
	case C.TRIANGLE_EVENT_ERROR:
		wrong := GameError{Message: string(data)}
		_ = json.Unmarshal(data, &wrong)
		if o.OnError != nil {
			o.OnError(wrong)
		} else {
			log.Printf("triangle: %s", wrong.Message)
		}
	}
}
