#![no_std]
#![no_main]

use cortex_m_rt::entry;
use panic_halt as _;
use stm32l4xx_hal::{delay::Delay, prelude::*, stm32};

#[entry]
fn main() -> ! {
    let cp = cortex_m::Peripherals::take().unwrap();
    let dp = stm32::Peripherals::take().unwrap();
    let mut flash = dp.FLASH.constrain();
    let mut rcc = dp.RCC.constrain();
    let mut pwr = dp.PWR.constrain(&mut rcc.apb1r1);
    let clocks = rcc.cfgr.freeze(&mut flash.acr, &mut pwr);
    let mut delay = Delay::new(cp.SYST, clocks);
    let mut a = dp.GPIOA.split(&mut rcc.ahb2);
    let mut ld2 = a.pa5.into_push_pull_output(&mut a.moder, &mut a.otyper);

    loop {
        ld2.set_high();
        delay.delay_ms(500_u32);
        ld2.set_low();
        delay.delay_ms(500_u32);
    }
}
