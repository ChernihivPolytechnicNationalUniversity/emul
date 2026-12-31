TOOL ?= $(HOME)/tools/arm-gnu-toolchain-14.2.rel1-x86_64-arm-none-eabi/bin/arm-none-eabi-
ST ?= $(HOME)/tools/st-staged

../examples/nucleo-f446re-echo.elf: echo.c
	$(TOOL)gcc -mcpu=cortex-m4 -mthumb -Os -Wall -Wextra -nostdlib -I$(ST)/core/Include -I$(ST)/f4/cmsis/Include \
		-Wl,-e,reset,--section-start=.isr_vector=0x08000000,-Ttext=0x08000008,--build-id=none -o $@ $<
