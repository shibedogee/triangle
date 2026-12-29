package triangle

import (
	"encoding/json"
	"errors"
	"os"
	"testing"
	"testing/fstest"
	"time"
)

// Tests run on goroutines of their own, but windows need the first thread.
var onMain = make(chan func())

func TestMain(m *testing.M) {
	done := make(chan int)
	go func() { done <- m.Run() }()
	for {
		select {
		case run := <-onMain:
			run()
		case code := <-done:
			os.Exit(code)
		}
	}
}

func inMain(run func()) {
	done := make(chan struct{})
	onMain <- func() { defer close(done); run() }
	<-done
}

func TestWrongOptions(t *testing.T) {
	page := fstest.MapFS{"index.html": {Data: []byte("<p>")}}
	for name, one := range map[string]struct {
		options Options
		want    error
	}{
		"nothing":     {Options{}, ErrArgument},
		"both":        {Options{Folder: ".", Files: page}, ErrArgument},
		"no game":     {Options{Files: fstest.MapFS{}}, ErrNoGame},
		"no folder":   {Options{Folder: "/nowhere"}, ErrNoGame},
		"state":       {Options{Files: page, State: []int{1}}, ErrArgument},
		"not JSON":    {Options{Files: page, State: func() {}}, ErrArgument},
		"no renderer": {Options{Files: page, Renderer: "canvas"}, ErrArgument},
		"size":        {Options{Files: page, Width: -1}, ErrArgument},
	} {
		inMain(func() {
			host, err := Open(one.options)
			if host != nil || !errors.Is(err, one.want) {
				t.Errorf("%s: got %v, want %v", name, err, one.want)
			}
		})
	}
}

// Plays an exported games/hosted, which TRIANGLE_HOST_GAME has. Needs a screen.
func TestGame(t *testing.T) {
	folder := os.Getenv("TRIANGLE_HOST_GAME")
	if folder == "" {
		t.Skip("TRIANGLE_HOST_GAME is not set")
	}
	type score struct {
		Player string `json:"player"`
		Hits   int    `json:"hits"`
		Text   string `json:"text,omitempty"`
	}
	var info Info
	var hello map[string]any
	var progress float64
	var got score
	hits := 0
	inMain(func() {
		var host *Host
		host, err := Open(Options{
			Files:      os.DirFS(folder),
			ID:         "triangle.test.go",
			State:      score{Player: "Gopher"},
			Paused:     true,
			Width:      640,
			Height:     360,
			OnProgress: func(done float64) { progress = done },
			OnError:    func(err GameError) { t.Error(err); host.Close() },
			OnLoaded: func(loaded Info) {
				info = loaded
				// From another goroutine, as programs do.
				go func() {
					if err := host.Start(); err != nil {
						t.Error(err)
					}
				}()
			},
			OnMessage: func(name string, data json.RawMessage) {
				if name == "hello" {
					_ = json.Unmarshal(data, &hello)
				}
				if name != "hit" {
					return
				}
				if hits++; hits > 1 {
					return
				}
				host.Pause()
				if err := host.SetState(map[string]any{"text": "\"é\u2028\\", "hits": 41}); err != nil {
					t.Error(err)
				}
				host.GetState(func(state json.RawMessage) {
					if err := json.Unmarshal(state, &got); err != nil {
						t.Error(err)
					}
					host.Close()
				})
			},
		})
		if err != nil {
			t.Error(err)
			return
		}
		defer host.Free()
		late := time.AfterFunc(40*time.Second, func() { t.Error("The game did not answer"); host.Close() })
		defer late.Stop()
		if err := host.Send("bad", func() {}); !errors.Is(err, ErrArgument) {
			t.Errorf("sent a function: %v", err)
		}
		if err := host.Run(); err != nil {
			t.Error(err)
		}
		if err := host.Send("late", 1); !errors.Is(err, ErrClosed) {
			t.Errorf("sent to a closed window: %v", err)
		}
		host.Free()
		if err := host.Start(); !errors.Is(err, ErrClosed) {
			t.Errorf("started what is freed: %v", err)
		}
	})
	if info.Name != "Hosted" || info.Version != "1.0" || info.Renderer == "" {
		t.Errorf("info is %+v", info)
	}
	if hello["player"] != "Gopher" || progress != 1 || hits == 0 {
		t.Errorf("hello %v, progress %v, %d hits", hello, progress, hits)
	}
	if want := (score{"Gopher", 41, "\"é\u2028\\"}); got != want {
		t.Errorf("state is %+v, want %+v", got, want)
	}
}
