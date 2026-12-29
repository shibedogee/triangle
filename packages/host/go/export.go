package triangle

/*
#include "triangle_host.h"
*/
import "C"

import (
	"errors"
	"io/fs"
	"log"
	"runtime/cgo"
	"unsafe"
)

//export triangleGoEvent
func triangleGoEvent(user C.uintptr_t, event C.int32_t, name, data *C.char) {
	cgo.Handle(user).Value().(*Host).tell(int(event), C.GoString(name), []byte(C.GoString(data)))
}

//export triangleGoRead
func triangleGoRead(user C.uintptr_t, path *C.char, file *C.triangle_file) C.int32_t {
	name := C.GoString(path)
	data, err := fs.ReadFile(cgo.Handle(user).Value().(*Host).options.Files, name)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			log.Printf("triangle: %v", err)
		}
		return 0
	}
	if len(data) > 0 && C.triangle_file_write(file, unsafe.Pointer(&data[0]), C.size_t(len(data))) != C.TRIANGLE_OK {
		return 0
	}
	return 1
}
