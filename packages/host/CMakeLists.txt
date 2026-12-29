# Builds triangle-host: cmake -B build && cmake --build build && ctest --test-dir build
cmake_minimum_required(VERSION 3.21)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()
project(triangle-host VERSION 1.0.0 LANGUAGES C CXX)

option(BUILD_SHARED_LIBS "Build a shared library, which most languages can load" ON)
option(TRIANGLE_HOST_TESTS "Build the tests and the example" ${PROJECT_IS_TOP_LEVEL})
set(TRIANGLE_HOST_CXX_STANDARD 20 CACHE STRING "C++ standard for webview. 11 is the lowest that works")

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
  set(CMAKE_BUILD_TYPE Release)
endif()
include(GNUInstallDirs)

add_library(triangle-host
  src/buffer.c src/host.c src/json.c src/platform_unix.c src/platform_windows.c src/server.c src/window.cc)
target_include_directories(triangle-host
  PUBLIC $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include> $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>
  PRIVATE src)
target_include_directories(triangle-host SYSTEM PRIVATE third_party/webview/core/include)
target_compile_definitions(triangle-host PRIVATE TRIANGLE_HOST_BUILD)
if(NOT BUILD_SHARED_LIBS)
  target_compile_definitions(triangle-host PUBLIC TRIANGLE_HOST_STATIC)
endif()
set_target_properties(triangle-host PROPERTIES
  C_STANDARD 17 C_STANDARD_REQUIRED ON C_EXTENSIONS OFF C_VISIBILITY_PRESET hidden
  CXX_STANDARD ${TRIANGLE_HOST_CXX_STANDARD} CXX_STANDARD_REQUIRED ON CXX_EXTENSIONS OFF CXX_VISIBILITY_PRESET hidden
  VISIBILITY_INLINES_HIDDEN ON POSITION_INDEPENDENT_CODE ON
  VERSION ${PROJECT_VERSION} SOVERSION ${PROJECT_VERSION_MAJOR})
if(MSVC)
  target_compile_options(triangle-host PRIVATE /W4 /utf-8)
else()
  target_compile_options(triangle-host PRIVATE -Wall -Wextra)
endif()

set(NOTICES ${CMAKE_CURRENT_SOURCE_DIR}/THIRD-PARTY-NOTICES.txt)
find_package(Threads REQUIRED)
target_link_libraries(triangle-host PRIVATE Threads::Threads)
if(WIN32)
  # Only a header, for the web view that is a part of Windows.
  include(FetchContent)
  FetchContent_Declare(webview2
    URL https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.1150.38/microsoft.web.webview2.1.0.1150.38.nupkg
    URL_HASH SHA256=921c004bd1764b585496b2eb3eec0a59a9a98e698246f1d9a3f1c08d1d84ebd5
    DOWNLOAD_NAME webview2.zip)
  FetchContent_MakeAvailable(webview2)
  target_include_directories(triangle-host SYSTEM PRIVATE ${webview2_SOURCE_DIR}/build/native/include)
  if(MINGW)
    target_include_directories(triangle-host SYSTEM PRIVATE third_party/webview/compatibility/mingw/include)
    # So that nobody has to ship the libraries of the compiler.
    target_link_options(triangle-host PRIVATE -static)
  endif()
  target_link_libraries(triangle-host PRIVATE advapi32 ole32 shell32 shlwapi user32 version ws2_32)
elseif(APPLE)
  target_link_libraries(triangle-host PRIVATE "-framework WebKit" ${CMAKE_DL_LIBS})
else()
  find_package(PkgConfig REQUIRED)
  # GTK 3 is on more systems. For GTK 4: -DTRIANGLE_HOST_GTK=4
  set(TRIANGLE_HOST_GTK 3 CACHE STRING "Version of GTK, 3 or 4")
  if(TRIANGLE_HOST_GTK EQUAL 4)
    pkg_check_modules(WEBKIT REQUIRED IMPORTED_TARGET gtk4 webkitgtk-6.0)
  else()
    pkg_check_modules(WEBKIT REQUIRED IMPORTED_TARGET gtk+-3.0 webkit2gtk-4.1)
  endif()
  target_link_libraries(triangle-host PRIVATE PkgConfig::WEBKIT ${CMAKE_DL_LIBS})
endif()

install(TARGETS triangle-host EXPORT triangle-host)
install(FILES include/triangle_host.h DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(FILES ${NOTICES} DESTINATION ${CMAKE_INSTALL_DATADIR}/triangle-host)
install(EXPORT triangle-host NAMESPACE triangle:: FILE triangle-host-config.cmake
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/triangle-host)

if(TRIANGLE_HOST_TESTS)
  enable_testing()
  add_executable(parts tests/parts.c src/buffer.c src/json.c src/platform_unix.c src/platform_windows.c src/server.c)
  target_link_libraries(parts PRIVATE Threads::Threads $<$<BOOL:${WIN32}>:ws2_32>)
  add_test(NAME parts COMMAND parts)
  add_executable(window tests/window.c)
  target_link_libraries(window PRIVATE triangle-host)
  add_executable(play examples/c/play.c)
  target_link_libraries(play PRIVATE triangle-host)
  set_target_properties(parts window play PROPERTIES C_STANDARD 17 C_STANDARD_REQUIRED ON)
  # An exported games/hosted, which test.sh makes. It needs a screen.
  set(TRIANGLE_HOST_GAME "" CACHE PATH "The exported game for the test with a window")
  if(TRIANGLE_HOST_GAME)
    add_test(NAME window COMMAND window ${TRIANGLE_HOST_GAME})
    set_tests_properties(window PROPERTIES TIMEOUT 60)
    if(TARGET PkgConfig::WEBKIT)
      add_executable(panel tests/panel.c)
      target_link_libraries(panel PRIVATE triangle-host PkgConfig::WEBKIT)
      set_target_properties(panel PROPERTIES C_STANDARD 17 C_STANDARD_REQUIRED ON)
      add_test(NAME panel COMMAND panel ${TRIANGLE_HOST_GAME})
      set_tests_properties(panel PROPERTIES TIMEOUT 60)
    endif()
  endif()
endif()
