#include "stm32f446xx.h"
#include "FreeRTOS.h"
#include "queue.h"
#include "semphr.h"
#include "task.h"
#include "timers.h"

enum { WORKER = 1, MUTEX_LOW = 2, PERIODIC = 3, ECHO = 3, BUTTON = 3, MUTEX_HIGH = 4, FP_REGISTERS = 32 };

volatile uint32_t failedAssert, stackOverflows, failedAllocations;
volatile uint32_t periods, blinks, presses, echoed, received;
volatile uint32_t workerRounds[2], corruptedRegisters;
volatile uint32_t boostedPriority, restoredPriority, inheritanceRounds;

static QueueHandle_t rx;
static SemaphoreHandle_t mutex;
static TaskHandle_t low, button;

void assertFailed(uint32_t line)
{
  taskDISABLE_INTERRUPTS();
  failedAssert = line;
  for (;;) {}
}

void vApplicationStackOverflowHook(TaskHandle_t task, char *name)
{
  (void)task;
  (void)name;
  stackOverflows++;
}

void vApplicationMallocFailedHook(void)
{
  failedAllocations++;
}

#if configUSE_IDLE_HOOK
void vApplicationIdleHook(void)
{
  __WFI();
}
#endif

void USART2_IRQHandler(void)
{
  BaseType_t woken = pdFALSE;
  if (USART2->SR & USART_SR_RXNE) {
    uint8_t byte = USART2->DR;
    received++;
    xQueueSendFromISR(rx, &byte, &woken);
  }
  portYIELD_FROM_ISR(woken);
}

void EXTI15_10_IRQHandler(void)
{
  BaseType_t woken = pdFALSE;
  EXTI->PR = EXTI_PR_PR13;
  vTaskNotifyGiveFromISR(button, &woken);
  portYIELD_FROM_ISR(woken);
}

static void periodicTask(void *unused)
{
  (void)unused;
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    xTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
    periods++;
  }
}

static void echoTask(void *unused)
{
  (void)unused;
  uint8_t byte;
  for (;;) {
    xQueueReceive(rx, &byte, portMAX_DELAY);
    if (byte >= 'a' && byte <= 'z') byte -= 'a' - 'A';
    while (!(USART2->SR & USART_SR_TXE)) taskYIELD();
    USART2->DR = byte;
    echoed++;
  }
}

static void buttonTask(void *unused)
{
  (void)unused;
  for (;;) presses += ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
}

static void holdRegisters(const uint32_t *pattern, uint32_t *after, uint32_t spins)
{
  __asm volatile(
      "vldmia %0, {s0-s31}\n"
      "1: subs %2, #1\n"
      "bne 1b\n"
      "vstmia %1, {s0-s31}\n"
      : "+r"(pattern), "+r"(after), "+r"(spins)
      :
      : "cc", "memory", "s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "s12", "s13", "s14", "s15", "s16", "s17", "s18", "s19", "s20", "s21", "s22", "s23", "s24", "s25", "s26", "s27", "s28", "s29", "s30", "s31");
}

static void floatingPointWorker(void *argument)
{
  uint32_t self = (uint32_t)argument;
  uint32_t pattern[FP_REGISTERS], after[FP_REGISTERS];
  for (uint32_t round = 0;; round++) {
    for (uint32_t i = 0; i < FP_REGISTERS; i++) pattern[i] = (self + 1) << 28 | round << 8 | i;
    holdRegisters(pattern, after, 100000);
    for (uint32_t i = 0; i < FP_REGISTERS; i++) corruptedRegisters += pattern[i] != after[i];
    workerRounds[self]++;
#if configUSE_TICKLESS_IDLE
    vTaskDelay(pdMS_TO_TICKS(50));
#endif
  }
}

static void mutexHighTask(void *unused)
{
  (void)unused;
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    xSemaphoreTake(mutex, portMAX_DELAY);
    xSemaphoreGive(mutex);
  }
}

static void mutexLowTask(void *high)
{
  for (;;) {
    xSemaphoreTake(mutex, portMAX_DELAY);
    xTaskNotifyGive((TaskHandle_t)high);
    boostedPriority = uxTaskPriorityGet(low);
    xSemaphoreGive(mutex);
    restoredPriority = uxTaskPriorityGet(low);
    inheritanceRounds++;
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

static void blink(TimerHandle_t timer)
{
  (void)timer;
  GPIOA->ODR ^= GPIO_ODR_OD5;
  blinks++;
}

static void startClocks(void)
{
  RCC->CR |= RCC_CR_HSEBYP;
  RCC->CR |= RCC_CR_HSEON;
  while (!(RCC->CR & RCC_CR_HSERDY)) {}
  RCC->APB1ENR |= RCC_APB1ENR_PWREN;
  (void)RCC->APB1ENR;
  PWR->CR |= PWR_CR_VOS;
  RCC->PLLCFGR = 0x28402d04;
  RCC->CR |= RCC_CR_PLLON;
  PWR->CR |= PWR_CR_ODEN;
  while (!(PWR->CSR & PWR_CSR_ODRDY)) {}
  PWR->CR |= PWR_CR_ODSWEN;
  while (!(PWR->CSR & PWR_CSR_ODSWRDY)) {}
  FLASH->ACR = FLASH_ACR_LATENCY_5WS | FLASH_ACR_ICEN | FLASH_ACR_DCEN | FLASH_ACR_PRFTEN;
  RCC->CFGR = RCC_CFGR_PPRE1_DIV4 | RCC_CFGR_PPRE2_DIV2;
  while (!(RCC->CR & RCC_CR_PLLRDY)) {}
  RCC->CFGR |= RCC_CFGR_SW_PLL;
  while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL) {}
  SystemCoreClockUpdate();
}

static void startPeripherals(void)
{
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
  RCC->APB1ENR |= RCC_APB1ENR_USART2EN | RCC_APB1ENR_TIM2EN;
  RCC->APB2ENR |= RCC_APB2ENR_SYSCFGEN;
  (void)RCC->APB2ENR;
  GPIOA->AFR[0] |= (7u << GPIO_AFRL_AFSEL2_Pos) | (7u << GPIO_AFRL_AFSEL3_Pos);
  GPIOA->MODER |= GPIO_MODER_MODE2_1 | GPIO_MODER_MODE3_1 | GPIO_MODER_MODE5_0;
  SYSCFG->EXTICR[3] |= SYSCFG_EXTICR4_EXTI13_PC;
  EXTI->FTSR |= EXTI_FTSR_TR13;
  EXTI->IMR |= EXTI_IMR_MR13;
  USART2->BRR = 0x187;
  USART2->CR1 = USART_CR1_UE | USART_CR1_TE | USART_CR1_RE | USART_CR1_RXNEIE;
  TIM2->PSC = 90 - 1;
  TIM2->EGR = TIM_EGR_UG;
  NVIC_SetPriority(USART2_IRQn, 6);
  NVIC_SetPriority(EXTI15_10_IRQn, 7);
  NVIC_EnableIRQ(USART2_IRQn);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
}

int main(void)
{
  TaskHandle_t high;
  NVIC_SetPriorityGrouping(0);
  startClocks();
  rx = xQueueCreate(64, sizeof(uint8_t));
  mutex = xSemaphoreCreateMutex();
  xTaskCreate(periodicTask, "periodic", 128, NULL, PERIODIC, NULL);
  xTaskCreate(echoTask, "echo", 128, NULL, ECHO, NULL);
  xTaskCreate(buttonTask, "button", 128, NULL, BUTTON, &button);
  xTaskCreate(floatingPointWorker, "fp0", 256, (void *)0, WORKER, NULL);
  xTaskCreate(floatingPointWorker, "fp1", 256, (void *)1, WORKER, NULL);
  xTaskCreate(mutexHighTask, "high", 128, NULL, MUTEX_HIGH, &high);
  xTaskCreate(mutexLowTask, "low", 128, high, MUTEX_LOW, &low);
  xTimerStart(xTimerCreate("blink", pdMS_TO_TICKS(500), pdTRUE, NULL, blink), 0);
  startPeripherals();
  TIM2->CR1 = TIM_CR1_CEN;
  vTaskStartScheduler();
  assertFailed(__LINE__);
}
