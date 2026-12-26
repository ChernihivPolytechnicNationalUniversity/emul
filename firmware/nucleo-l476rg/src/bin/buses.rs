//! Write a byte to the 24C02 at 0x50, read it back, then send the byte
//! through SPI1 with D11 (MOSI) wired to D12 (MISO).
#![no_std]
#![no_main]

use core::fmt::Write;
use cortex_m_rt::entry;
use panic_halt as _;
use stm32l4xx_hal::{
    delay::Delay,
    hal::spi::MODE_0,
    i2c::{Config, I2c},
    prelude::*,
    serial::Serial,
    spi::Spi,
    stm32,
};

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
    let mut b = dp.GPIOB.split(&mut rcc.ahb2);
    let tx = a
        .pa2
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let rx = a
        .pa3
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let mut console = Serial::usart2(dp.USART2, (tx, rx), 38_400.bps(), clocks, &mut rcc.apb1r1);

    let scl = b
        .pb8
        .into_alternate_open_drain(&mut b.moder, &mut b.otyper, &mut b.afrh);
    let sda = b
        .pb9
        .into_alternate_open_drain(&mut b.moder, &mut b.otyper, &mut b.afrh);
    let mut i2c = I2c::i2c1(
        dp.I2C1,
        (scl, sda),
        Config::new(100.kHz(), clocks),
        &mut rcc.apb1r1,
    );
    let sck = a
        .pa5
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let miso = a
        .pa6
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let mosi = a
        .pa7
        .into_alternate(&mut a.moder, &mut a.otyper, &mut a.afrl);
    let mut spi = Spi::spi1(
        dp.SPI1,
        (sck, miso, mosi),
        MODE_0,
        100.kHz(),
        clocks,
        &mut rcc.apb2,
    );

    // Write once per reset to limit EEPROM wear. Allow time for the write cycle.
    const DATA: u8 = 0xa5;
    let _ = console.write_str("24C02 at 0x50, SPI1 loopback\r\n");
    if i2c.write(0x50, &[0x40, DATA]).is_err() {
        let _ = console.write_str("EEPROM write failed\r\n");
    }
    delay.delay_ms(10_u32);
    loop {
        let mut byte = [0u8];
        if i2c.write_read(0x50, &[0x40], &mut byte).is_ok() && byte[0] == DATA {
            let _ = console.write_str("I2C1 read A5. ");
            if spi.transfer(&mut byte).is_ok() && byte[0] == DATA {
                let _ = console.write_str("SPI1 received A5.\r\n");
            } else {
                let _ = console.write_str("Check D11 to D12.\r\n");
            }
        } else {
            let _ = console.write_str("Check D15 and D14.\r\n");
        }
        delay.delay_ms(500_u32);
    }
}
