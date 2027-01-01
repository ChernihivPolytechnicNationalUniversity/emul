#include "stm32f446xx.h"
#include "console.h"
#include <stdbool.h>

volatile uint32_t phase, phaseTick, lastBlink, timerUpdates;
volatile uint32_t extiEdges, presses;
volatile uint32_t rxWords, txWords, lastSR, lastDR;
volatile uint32_t parityErrors, framingErrors, noiseErrors, overruns, idleEvents, drops;

enum { RX_ERROR = 0x200 };
typedef struct {
  uint16_t words[256];
  uint8_t head, tail;
} Ring;

static volatile Ring rx, tx;

static bool enqueue(volatile Ring *ring, uint16_t word)
{
  uint8_t head = ring->head;
  uint8_t next = head + 1;
  if (next == ring->tail) {
    drops++;
    return false;
  }
  ring->words[head] = word;
  ring->head = next;
  return true;
}

static uint16_t dequeue(volatile Ring *ring)
{
  uint8_t tail = ring->tail;
  uint16_t word = ring->words[tail];
  ring->tail = tail + 1;
  return word;
}

void transmit(uint16_t word)
{
  __disable_irq();
  if (enqueue(&tx, word)) USART2->CR1 |= USART_CR1_TXEIE;
  __enable_irq();
}

static void receive(uint32_t status, uint32_t control)
{
  uint32_t errors = status & (USART_SR_PE | USART_SR_FE | USART_SR_NE | USART_SR_ORE);
  bool idle = (status & USART_SR_IDLE) && (control & USART_CR1_IDLEIE);
  if (!(status & USART_SR_RXNE) && !errors && !idle) return;

  uint32_t word = USART2->DR;
  if (idle) idleEvents++;
  if (!(status & USART_SR_RXNE) && !errors) return;

  lastSR = status;
  lastDR = word;
  if (status & USART_SR_RXNE) rxWords++;
  if (errors) {
    if (errors & USART_SR_PE) parityErrors++;
    if (errors & USART_SR_FE) framingErrors++;
    if (errors & USART_SR_NE) noiseErrors++;
    if (errors & USART_SR_ORE) overruns++;
    enqueue(&rx, RX_ERROR);
    return;
  }
  unsigned mask = (control & USART_CR1_M) ? 0x1ff : 0xff;
  if (control & USART_CR1_PCE) mask >>= 1;
  enqueue(&rx, word & mask);
}

void USART2_IRQHandler(void)
{
  uint32_t status = USART2->SR;
  uint32_t control = USART2->CR1;
  receive(status, control);
  if ((control & USART_CR1_TXEIE) && (USART2->SR & USART_SR_TXE)) {
    uint16_t word = dequeue(&tx);
    if (tx.tail == tx.head) USART2->CR1 = control & ~USART_CR1_TXEIE;
    USART2->DR = word;
    txWords++;
  }
}

static volatile bool fallingEdge;
static bool held;
static unsigned consecutive;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & EXTI_PR_PR13) {
    EXTI->PR = EXTI_PR_PR13;
    extiEdges++;
    fallingEdge = true;
  }
}

static void sampleButton(void)
{
  bool low = !(GPIOC->IDR & GPIO_IDR_ID13);
  if (!low) fallingEdge = false;
  if (low == held || (!held && !fallingEdge)) {
    consecutive = 0;
  } else if (++consecutive == 20) {
    held = low;
    if (held) presses++;
    consecutive = 0;
  }
}

void TIM2_IRQHandler(void)
{
  TIM2->SR = 0;
  timerUpdates++;
}

void SysTick_Handler(void)
{
  uint32_t tick = ++phaseTick;
  sampleButton();
  if (tick - lastBlink == 500) {
    lastBlink = tick;
    GPIOA->BSRR = (GPIOA->ODR & GPIO_ODR_OD5) ? GPIO_BSRR_BR5 : GPIO_BSRR_BS5;
  }
  if (phase == 'H' && tick == 1000) {
    SysTick->CTRL = 0;
    SCB->ICSR = SCB_ICSR_PENDSTCLR_Msk;
  }
}

static void startPhase(uint32_t name, uint32_t hclk, uint32_t timerHz, uint32_t brr)
{
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN;
  RCC->APB1ENR |= RCC_APB1ENR_USART2EN | RCC_APB1ENR_TIM2EN;
  RCC->APB2ENR |= RCC_APB2ENR_SYSCFGEN;
  (void)RCC->AHB1ENR;
  (void)RCC->APB1ENR;
  (void)RCC->APB2ENR;

  GPIOA->BSRR = GPIO_BSRR_BR5;
  GPIOA->OSPEEDR |= GPIO_OSPEEDR_OSPEED2_0;
  GPIOA->AFR[0] |= (7u << GPIO_AFRL_AFSEL2_Pos) | (7u << GPIO_AFRL_AFSEL3_Pos);
  GPIOA->MODER |= GPIO_MODER_MODE2_1 | GPIO_MODER_MODE3_1 | GPIO_MODER_MODE5_0;
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~SYSCFG_EXTICR4_EXTI13) | SYSCFG_EXTICR4_EXTI13_PC;
  EXTI->FTSR |= EXTI_FTSR_TR13;
  EXTI->PR = EXTI_PR_PR13;
  EXTI->IMR |= EXTI_IMR_MR13;

  USART2->CR1 = USART_CR1_UE;
  USART2->BRR = brr;
  USART2->CR1 |= USART_CR1_TE | USART_CR1_RE | USART_CR1_RXNEIE;

  TIM2->PSC = timerHz / 1000000 - 1;
  TIM2->ARR = 999;
  TIM2->EGR = TIM_EGR_UG;
  while (!(TIM2->SR & TIM_SR_UIF)) {}
  TIM2->SR = 0;
  TIM2->DIER = TIM_DIER_UIE;

  NVIC_ClearPendingIRQ(USART2_IRQn);
  NVIC_ClearPendingIRQ(EXTI15_10_IRQn);
  NVIC_ClearPendingIRQ(TIM2_IRQn);
  NVIC_EnableIRQ(USART2_IRQn);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
  NVIC_EnableIRQ(TIM2_IRQn);
  phase = name;
  phaseTick = 0;
  lastBlink = 0;
  timerUpdates = 0;
  SysTick->CTRL = 0;
  SCB->ICSR = SCB_ICSR_PENDSTCLR_Msk;
  SysTick->LOAD = hclk / 1000 - 1;
  SysTick->VAL = 0;
  TIM2->CR1 = TIM_CR1_CEN;
  SysTick->CTRL = SysTick_CTRL_CLKSOURCE_Msk | SysTick_CTRL_TICKINT_Msk | SysTick_CTRL_ENABLE_Msk;
}

static void switchToPLL(void)
{
  EXTI->IMR &= ~EXTI_IMR_MR13;
  USART2->CR1 = 0;
  TIM2->CR1 = 0;
  TIM2->DIER = 0;
  RCC->AHB1ENR &= ~(RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOCEN);
  RCC->APB1ENR &= ~(RCC_APB1ENR_USART2EN | RCC_APB1ENR_TIM2EN);
  RCC->APB2ENR &= ~RCC_APB2ENR_SYSCFGEN;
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
  FLASH->ACR = FLASH_ACR_LATENCY_5WS;
  while ((FLASH->ACR & FLASH_ACR_LATENCY) != FLASH_ACR_LATENCY_5WS) {}
  RCC->CFGR = RCC_CFGR_PPRE1_DIV4 | RCC_CFGR_PPRE2_DIV2;
  while (!(RCC->CR & RCC_CR_PLLRDY)) {}
  RCC->CFGR |= RCC_CFGR_SW_PLL;
  while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL) {}
  SystemCoreClockUpdate();
}

int main(void)
{
  NVIC_SetPriorityGrouping(0);
  NVIC_SetPriority(USART2_IRQn, 1);
  NVIC_SetPriority(EXTI15_10_IRQn, 2);
  NVIC_SetPriority(SysTick_IRQn, 3);
  NVIC_SetPriority(TIM2_IRQn, 3);
  startPhase('H', 16000000, 16000000, 0x008b);

  for (;;) {
    while (rx.tail != rx.head) {
      uint16_t word = dequeue(&rx);
      if (word == RX_ERROR) resetLine();
      else if (rawEcho) transmit(word);
      else typeByte(word);
    }
    __disable_irq();
    if (rx.tail == rx.head && tx.tail == tx.head && (USART2->SR & USART_SR_TC)) {
      if (phase == 'H' && phaseTick == 1000) {
        switchToPLL();
        startPhase('P', 180000000, 90000000, 0x0187);
      } else {
        __WFI();
      }
    }
    __enable_irq();
  }
}
