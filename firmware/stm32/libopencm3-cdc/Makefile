# A libopencm3 program the way its examples build: the library from $(OPENCM3_DIR) (cloned and
# built for stm32/f4 in the emul-stm32 image), our linker script, newlib nano. `make OUT=x.elf`.
OPENCM3_DIR ?= /opt/libopencm3
OUT ?= build/cdc.elf
CC = arm-none-eabi-gcc
CFLAGS = -mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16 -DSTM32F4 -O2 -g3 -Wall -Wextra \
         -ffunction-sections -fdata-sections -I$(OPENCM3_DIR)/include $(DEFS)
LDFLAGS = -mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16 -nostartfiles -specs=nano.specs -specs=nosys.specs \
          -Wl,--gc-sections -L$(OPENCM3_DIR)/lib -Tblackpill.ld

$(OUT): main.c blackpill.ld
	@mkdir -p $(dir $(OUT))
	$(CC) $(CFLAGS) main.c -o $@ $(LDFLAGS) -lopencm3_stm32f4

.PHONY: $(OUT)
