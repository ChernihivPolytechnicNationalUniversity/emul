#include <painlessMesh.h>

Scheduler tasks;
painlessMesh mesh;

void report() {
  mesh.sendBroadcast("hello from " + String(mesh.getNodeId()));
}
Task reporting(TASK_SECOND, TASK_FOREVER, &report);

void setup() {
  Serial.begin(115200);
  mesh.setDebugMsgTypes(ERROR | STARTUP | CONNECTION);
  mesh.init("emul-mesh", "mesh-pass", &tasks, 5555);
  mesh.onReceive([](uint32_t from, String &text) {
    Serial.printf("got %u: %s\n", from, text.c_str());
  });
  mesh.onChangedConnections([]() {
    Serial.printf("nodes %u\n", mesh.getNodeList().size());
  });
  Serial.printf("me %u\n", mesh.getNodeId());
  tasks.addTask(reporting);
  reporting.enable();
}

void loop() {
  mesh.update();
}
