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

    // D6 (PB10, CN9 pin 7) -> 330 ohms -> LED anode. Connect the cathode to GND.
    let mut b = dp.GPIOB.split(&mut rcc.ahb2);
    let mut d6 = b.pb10.into_push_pull_output(&mut b.moder, &mut b.otyper);

    loop {
        d6.set_high();
        delay.delay_ms(500_u32);
        d6.set_low();
        delay.delay_ms(500_u32);
    }
}
