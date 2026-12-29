// Command webview2 gets the header file of WebView2, which only programs for Windows need, and puts it
// where the triangle package looks for it: third_party/webview2. Run it once before the first build.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
)

// The same as in CMakeLists.txt.
const (
	version = "1.0.1150.38"
	sum     = "921c004bd1764b585496b2eb3eec0a59a9a98e698246f1d9a3f1c08d1d84ebd5"
)

func main() {
	log.SetFlags(0)
	_, here, _, _ := runtime.Caller(0)
	folder := filepath.Join(filepath.Dir(here), "..", "..", "third_party", "webview2")
	if err := get(folder); err != nil {
		log.Fatal("webview2: ", err)
	}
	fmt.Println("WebView2", version, "is in", filepath.Clean(folder))
}

func get(folder string) error {
	answer, err := http.Get("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/" + version +
		"/microsoft.web.webview2." + version + ".nupkg")
	if err != nil {
		return err
	}
	defer answer.Body.Close()
	if answer.StatusCode != http.StatusOK {
		return fmt.Errorf("nuget.org answered %s", answer.Status)
	}
	data, err := io.ReadAll(answer.Body)
	if err != nil {
		return err
	}
	if got := sha256.Sum256(data); hex.EncodeToString(got[:]) != sum {
		return fmt.Errorf("the download is not the file that it should be")
	}
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	for _, name := range []string{"build/native/include/WebView2.h", "LICENSE.txt"} {
		text, err := fs.ReadFile(archive, name)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(folder, filepath.Base(name)), text, 0o644); err != nil {
			return err
		}
	}
	return nil
}
