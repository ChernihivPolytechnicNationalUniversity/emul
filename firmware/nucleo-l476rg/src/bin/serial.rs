//! USART2 over ST-LINK. DMA1 channel 6 receives into a circular buffer.
//! Type in the serial terminal to see ASCII letters echoed in upper case.
#![no_std]
#![no_main]

use core::fmt::Write;
use cortex_m_rt::entry;
use panic_halt as _;
use stm32l4xx_hal::{delay::Delay, dma::CircReadDma, prelude::*, serial::Serial, stm32};

#[entry]
fn main() -> ! {
    static mut RING: [u8; 64] = [0; 64];
    let cp = cortex_m::Peripherals::take().unwrap();
    let dp = stm32::Peripherals::take().unwrap();
    let mut flash = dp.FLASH.constrain();
    let mut rcc = dp.RCC.constrain();
    let mut pwr = dp.PWR.constrain(&mut rcc.apb1r1);
    let clocks = rcc.cfgr.freeze(&mut flash.acr, &mut pwr);
    let mut delay = Delay::new(cp.SYST, clocks);
    let mut a = dp.GPIOA.split(&mut rcc.ahb2);
    let tx = a
        .pa2
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let rx = a
        .pa3
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let serial = Serial::usart2(dp.USART2, (tx, rx), 38_400.bps(), clocks, &mut rcc.apb1r1);
    let (mut tx, rx) = serial.split();
    let channel = dp.DMA1.split(&mut rcc.ahb1).6;
    let mut input = rx.with_dma(channel).circ_read(RING);
    let mut bytes = [0u8; 64];
    let _ = tx.write_str("USART2 ready. Type here for uppercase echo.\r\n");
    loop {
        if let Ok(n) = input.read(&mut bytes) {
            for byte in &bytes[..n] {
                let upper = byte.to_ascii_uppercase();
                while tx.write(upper).is_err() {}
            }
        }
        delay.delay_ms(1_u32);
    }
}
