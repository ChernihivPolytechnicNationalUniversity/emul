#include "console.h"
#include <stdbool.h>

const uint32_t rawEcho = 0;

static uint8_t line[31];
static unsigned length;
static bool tooLong, afterCR;

static void output(const char *text)
{
  while (*text) transmit(*text++);
}

static void result(int32_t value)
{
  transmit('=');
  if (value < 0) transmit('-');
  uint32_t magnitude = value < 0 ? 0u - (uint32_t)value : (uint32_t)value;
  char digits[10];
  unsigned count = 0;
  do {
    digits[count++] = '0' + magnitude % 10;
    magnitude /= 10;
  } while (magnitude);
  while (count) transmit(digits[--count]);
  output("\r\n");
}

static unsigned cursor;
static bool overflow;

static void skipSpaces(void)
{
  while (cursor < length && (line[cursor] == ' ' || line[cursor] == '\t')) cursor++;
}

static bool operand(int32_t *value)
{
  skipSpaces();
  bool negative = cursor < length && line[cursor] == '-';
  if (negative || (cursor < length && line[cursor] == '+')) cursor++;
  unsigned start = cursor;
  uint32_t limit = negative ? (uint32_t)INT32_MAX + 1 : INT32_MAX;
  uint32_t magnitude = 0;
  while (cursor < length && line[cursor] >= '0' && line[cursor] <= '9') {
    unsigned digit = line[cursor++] - '0';
    if (magnitude > (limit - digit) / 10) overflow = true;
    else magnitude = magnitude * 10 + digit;
  }
  *value = negative ? -(int64_t)magnitude : magnitude;
  return cursor > start;
}

static const char *calculate(int32_t *answer)
{
  if (tooLong) return "ERR LONG\r\n";
  cursor = 0;
  overflow = false;
  skipSpaces();
  if (cursor == length) return "";

  int32_t left, right;
  if (!operand(&left)) return "ERR SYNTAX\r\n";
  skipSpaces();
  if (cursor == length) return "ERR SYNTAX\r\n";
  uint8_t op = line[cursor++];
  if (op != '+' && op != '-' && op != '*' && op != '/') return "ERR SYNTAX\r\n";
  if (!operand(&right)) return "ERR SYNTAX\r\n";
  skipSpaces();
  if (cursor != length) return "ERR SYNTAX\r\n";
  if (overflow) return "ERR OVERFLOW\r\n";

  int64_t value;
  switch (op) {
    case '+': value = (int64_t)left + right; break;
    case '-': value = (int64_t)left - right; break;
    case '*': value = (int64_t)left * right; break;
    default:
      if (!right) return "ERR DIV0\r\n";
      if (left == INT32_MIN && right == -1) return "ERR OVERFLOW\r\n";
      value = left / right;
  }
  if (value < INT32_MIN || value > INT32_MAX) return "ERR OVERFLOW\r\n";
  *answer = (int32_t)value;
  return 0;
}

void resetLine(void)
{
  length = 0;
  tooLong = false;
  afterCR = false;
}

void typeByte(uint8_t byte)
{
  bool folded = afterCR && byte == '\n';
  afterCR = false;
  if (folded) return;
  if (byte == '\r' || byte == '\n') {
    output("\r\n");
    int32_t answer;
    const char *message = calculate(&answer);
    if (message) output(message);
    else result(answer);
    resetLine();
    afterCR = byte == '\r';
  } else if (byte == '\b' || byte == 0x7f) {
    if (length && !tooLong) {
      length--;
      output("\b \b");
    }
  } else {
    transmit(byte);
    if (length < sizeof line) line[length++] = byte;
    else tooLong = true;
  }
}
