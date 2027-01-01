#include "bflb_mtimer.h"
#include "bl616_aon.h"
#include "bl616_hbn.h"
#include "bl616_pds.h"
#include "bl616_pm.h"
#include "board.h"
#include <stdio.h>

#define STAGE (*(volatile uint32_t *)0x20010800)
#define KEPT (*(volatile uint32_t *)0x20010804)
#define SLEEP_COUNTS (32768 / 5)
#define BUTTON 16

static __attribute__((section(".noinit_ram"), used)) volatile uint32_t in_ram;

static void sleep_until_rtc(void)
{
    uint32_t low, high;
    HBN_Clear_RTC_INT();
    HBN_Enable_RTC_Counter();
    HBN_Get_RTC_Timer_Val(&low, &high);
    HBN_Set_RTC_Timer(HBN_RTC_INT_DELAY_0T, low + SLEEP_COUNTS, high, HBN_RTC_COMP_BIT0_39);
    pm_pds_mask_all_wakeup_src();
    HBN_Pin_WakeUp_Mask(0xF);
    HBN_Clear_IRQ(HBN_INT_RTC);
    pm_pds_wakeup_src_en(PDS_WAKEUP_BY_HBN_IRQ_OUT_EN_POS);
    pm_pds_mode_enter(PM_PDS_LEVEL_15, 0);
}

static void hibernate_until_pin(void)
{
    HBN_AON_PAD_CFG_Type pad = { .ctrlEn = 1, .ie = 1, .oe = 0, .pullUp = 0, .pullDown = 1 };
    HBN_Aon_Pad_Cfg(ENABLE, BUTTON - 16, &pad);
    HBN_Aon_Pad_WakeUpCfg(DISABLE, HBN_GPIO_INT_TRIGGER_SYNC_RISING_EDGE, 0xE, DISABLE, 7);
    pm_hbn_mode_enter(PM_HBN_LEVEL_0, 0);
}

int main(void)
{
    uint8_t event;
    HBN_Get_Reset_Event(&event);
    if (event & 2) STAGE = 0;
    HBN_Clr_Reset_Event();
    printf("stage %lu irq %08lx\r\n", STAGE, BL_RD_REG(HBN_BASE, HBN_IRQ_STAT));
    if (STAGE == 0) {
        in_ram = 0x600dcafe;
        KEPT = 0x5afe;
        STAGE = 1;
        bflb_mtimer_delay_ms(10);
        sleep_until_rtc();
    } else if (STAGE == 1) {
        printf("OCRAM %08lx\r\n", in_ram);
        STAGE = 2;
        bflb_mtimer_delay_ms(10);
        hibernate_until_pin();
    }
    printf("HBN RAM %08lx\r\n", KEPT);
    for (;;) __asm__ volatile("wfi");
}
