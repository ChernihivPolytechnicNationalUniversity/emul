#![no_std]
#![no_main]

use cortex_m_rt::entry;
use panic_halt as _;
use stm32l4xx_hal::{prelude::*, stm32};

#[entry]
fn main() -> ! {
    let dp = stm32::Peripherals::take().unwrap();
    let mut flash = dp.FLASH.constrain();
    let mut rcc = dp.RCC.constrain();
    let mut pwr = dp.PWR.constrain(&mut rcc.apb1r1);
    let _clocks = rcc.cfgr.sysclk(80.MHz()).freeze(&mut flash.acr, &mut pwr);
    let mut a = dp.GPIOA.split(&mut rcc.ahb2);
    let mut c = dp.GPIOC.split(&mut rcc.ahb2);
    let mut ld2 = a.pa5.into_push_pull_output(&mut a.moder, &mut a.otyper);
    // R30 on the board pulls PC13 high until B1 is pressed.
    let b1 = c.pc13.into_floating_input(&mut c.moder, &mut c.pupdr);

    loop {
        if b1.is_low() {
            ld2.set_high();
        } else {
            ld2.set_low();
        }
    }
}
