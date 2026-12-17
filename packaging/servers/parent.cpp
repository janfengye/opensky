// Opensky holds the other end of stdin open for as long as it runs. If the app
// crashes or is force quit, the pipe closes and the server exits too.
#include <cstdio>
#include <cstdlib>
#include <thread>

namespace {
struct Parent {
    Parent() {
        std::thread([] {
            while (std::getchar() != EOF) {
            }
            std::_Exit(0);
        }).detach();
    }
} parent;
}
