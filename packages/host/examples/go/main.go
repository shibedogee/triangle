// Shows an exported game in a window and prints what it says: go run ./examples/go <folder>
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"

	triangle "triangle-host/go"
)

func main() {
	log.SetFlags(0)
	if len(os.Args) != 2 {
		log.Fatal("Usage: play <folder of an exported game>")
	}
	host, err := triangle.Open(triangle.Options{
		Folder: os.Args[1],
		ID:     "triangle.example.go",
		State:  map[string]any{"player": "Go"},
		OnLoaded: func(game triangle.Info) {
			fmt.Printf("%s %s is loaded and draws with %s\n", game.Name, game.Version, game.Renderer)
		},
		OnMessage: func(name string, data json.RawMessage) { fmt.Printf("%s: %s\n", name, data) },
	})
	if err != nil {
		log.Fatal(err)
	}
	defer host.Free()
	if err := host.Run(); err != nil {
		log.Fatal(err)
	}
}
