#ifdef EEPROM
#include <stdio.h>
#include <string.h>
#include "board.h"

#define EEPROM_ADDRESS (0x50 << 1)
#define PAGE 0x20

static I2C_HandleTypeDef bus;
static DMA_HandleTypeDef receiver;
static volatile uint8_t received;

void DMA2_Channel6_IRQHandler(void)
{
  HAL_DMA_IRQHandler(&receiver);
}

void I2C1_EV_IRQHandler(void)
{
  HAL_I2C_EV_IRQHandler(&bus);
}

void I2C1_ER_IRQHandler(void)
{
  HAL_I2C_ER_IRQHandler(&bus);
}

void HAL_I2C_MemRxCpltCallback(I2C_HandleTypeDef *from)
{
  (void)from;
  received = 1;
}

static void Bus_Init(void)
{
  GPIO_InitTypeDef pins = {0};

  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_I2C1_CLK_ENABLE();
  __HAL_RCC_DMA2_CLK_ENABLE();
  pins.Pin = GPIO_PIN_8 | GPIO_PIN_9;
  pins.Mode = GPIO_MODE_AF_OD;
  pins.Pull = GPIO_NOPULL;
  pins.Speed = GPIO_SPEED_FREQ_VERY_HIGH;
  pins.Alternate = GPIO_AF4_I2C1;
  HAL_GPIO_Init(GPIOB, &pins);

  receiver.Instance = DMA2_Channel6;
  receiver.Init.Request = DMA_REQUEST_5;
  receiver.Init.Direction = DMA_PERIPH_TO_MEMORY;
  receiver.Init.PeriphInc = DMA_PINC_DISABLE;
  receiver.Init.MemInc = DMA_MINC_ENABLE;
  receiver.Init.PeriphDataAlignment = DMA_PDATAALIGN_BYTE;
  receiver.Init.MemDataAlignment = DMA_MDATAALIGN_BYTE;
  receiver.Init.Mode = DMA_NORMAL;
  receiver.Init.Priority = DMA_PRIORITY_LOW;
  if (HAL_DMA_Init(&receiver) != HAL_OK)
    Fail();
  __HAL_LINKDMA(&bus, hdmarx, receiver);
  HAL_NVIC_EnableIRQ(DMA2_Channel6_IRQn);
  HAL_NVIC_EnableIRQ(I2C1_EV_IRQn);
  HAL_NVIC_EnableIRQ(I2C1_ER_IRQn);

  bus.Instance = I2C1;
  bus.Init.Timing = 0x10909CEC;
  bus.Init.OwnAddress1 = 0;
  bus.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
  bus.Init.DualAddressMode = I2C_DUALADDRESS_DISABLE;
  bus.Init.GeneralCallMode = I2C_GENERALCALL_DISABLE;
  bus.Init.NoStretchMode = I2C_NOSTRETCH_DISABLE;
  if (HAL_I2C_Init(&bus) != HAL_OK || HAL_I2CEx_ConfigAnalogFilter(&bus, I2C_ANALOGFILTER_ENABLE) != HAL_OK)
    Fail();
}

int main(void)
{
  static const char written[] = "L476 HAL";
  char read[sizeof written] = "";

  HAL_Init();
  Clock_80MHz();
  Console_Init();
  Bus_Init();

  const HAL_StatusTypeDef write = HAL_I2C_Mem_Write(&bus, EEPROM_ADDRESS, PAGE, I2C_MEMADD_SIZE_8BIT, (uint8_t *)written, strlen(written), 100);
  const uint32_t from = HAL_GetTick();
  const HAL_StatusTypeDef ready = HAL_I2C_IsDeviceReady(&bus, EEPROM_ADDRESS, 1000, 100);
  const uint32_t cycle = HAL_GetTick() - from;
  printf("write %d, ready %d after %lu ms\r\n", write, ready, cycle);

  if (HAL_I2C_Mem_Read_DMA(&bus, EEPROM_ADDRESS, PAGE, I2C_MEMADD_SIZE_8BIT, (uint8_t *)read, strlen(written)) != HAL_OK)
    Fail();
  while (!received)
  {
  }
  printf("read \"%s\"\r\n", read);
  while (1)
  {
  }
}
#endif
