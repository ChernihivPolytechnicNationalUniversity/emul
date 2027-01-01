/** pico-quick-toolchain 5.0.0 builds newlib for a core that reads words at any address; Hazard3 traps on them (RP2350 datasheet, 3.8.3.3). */
#include <stddef.h>
#include <stdint.h>

#define ALIGNED(a, b) ((((uintptr_t)(a) | (uintptr_t)(b)) & 3) == 0)

size_t strlen(const char *s);
int __real_memcmp(const void *a, const void *b, size_t n);
int __real_strcmp(const char *a, const char *b);
int __real_strncmp(const char *a, const char *b, size_t n);
void *__real_memccpy(void *to, const void *from, int end, size_t n);
char *__real_stpcpy(char *to, const char *from);
char *__real_stpncpy(char *to, const char *from, size_t n);

int __wrap_memcmp(const void *a, const void *b, size_t n) {
  if (ALIGNED(a, b)) return __real_memcmp(a, b, n);
  const unsigned char *p = a, *q = b;
  for (; n; n--, p++, q++) if (*p != *q) return *p - *q;
  return 0;
}

int __wrap_strcmp(const char *a, const char *b) {
  if (ALIGNED(a, b)) return __real_strcmp(a, b);
  for (; *a && *a == *b; a++) b++;
  return (unsigned char)*a - (unsigned char)*b;
}

int __wrap_strncmp(const char *a, const char *b, size_t n) {
  if (ALIGNED(a, b)) return __real_strncmp(a, b, n);
  for (; n; n--, a++, b++) if (!*a || *a != *b) return (unsigned char)*a - (unsigned char)*b;
  return 0;
}

void *__wrap_memccpy(void *to, const void *from, int end, size_t n) {
  if (ALIGNED(to, from)) return __real_memccpy(to, from, end, n);
  unsigned char *p = to;
  for (const unsigned char *q = from; n; n--) if ((*p++ = *q++) == (unsigned char)end) return p;
  return NULL;
}

char *__wrap_stpcpy(char *to, const char *from) {
  if (ALIGNED(to, from)) return __real_stpcpy(to, from);
  for (; (*to = *from); from++) to++;
  return to;
}

char *__wrap_stpncpy(char *to, const char *from, size_t n) {
  if (ALIGNED(to, from)) return __real_stpncpy(to, from, n);
  for (; n && (*to = *from); n--, from++) to++;
  for (size_t i = 0; i < n; i++) to[i] = 0;
  return to;
}

char *__wrap_strcpy(char *to, const char *from) {
  __wrap_stpcpy(to, from);
  return to;
}

char *__wrap_strncpy(char *to, const char *from, size_t n) {
  __wrap_stpncpy(to, from, n);
  return to;
}

char *__wrap_strcat(char *to, const char *from) {
  __wrap_stpcpy(to + strlen(to), from);
  return to;
}
