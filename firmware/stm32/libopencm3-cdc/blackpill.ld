/* STM32F411CEU6: 512 KiB flash, 128 KiB SRAM (DS10314 §3.4); sections from libopencm3. */
MEMORY
{
  rom (rx)  : ORIGIN = 0x08000000, LENGTH = 512K
  ram (rwx) : ORIGIN = 0x20000000, LENGTH = 128K
}
INCLUDE cortex-m-generic.ld
