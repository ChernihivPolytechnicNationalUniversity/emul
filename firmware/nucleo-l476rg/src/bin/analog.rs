//! Turn the A0 pot to vary PWM on D6. Probe A2 for the matching DC voltage.
//! DMA1 copies each pair of ADC readings into RAM. USART2 reports them over USB.
#![no_std]
#![no_main]

use core::fmt::Write;
use cortex_m_rt::entry;
use panic_halt as _;
use stm32l4xx_hal::{
    adc::{DmaMode, SampleTime, Sequence, ADC},
    delay::Delay,
    dma::Transfer,
    prelude::*,
    rcc::Enable,
    serial::Serial,
    stm32,
};

#[entry]
fn main() -> ! {
    static mut SAMPLES: [u16; 2] = [0; 2];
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

    let d6 = b
        .pb10
        .into_alternate(&mut b.moder, &mut b.otyper, &mut b.afrh);
    let mut pwm = dp.TIM2.pwm(d6, 1.kHz(), clocks, &mut rcc.apb1r1);
    pwm.enable();
    let _a2 = a.pa4.into_analog(&mut a.moder, &mut a.pupdr);
    stm32::DAC::enable(&mut rcc.apb1r1);
    dp.DAC.cr.write(|w| w.en1().set_bit());

    let mut a0 = a.pa0.into_analog(&mut a.moder, &mut a.pupdr);
    // HAL 0.7.1 sets MODER only. Close PA0's analog switch before starting ADC1.
    // This entry point owns GPIOA and no interrupt uses it.
    unsafe {
        (*stm32::GPIOA::ptr())
            .ascr
            .modify(|_, w| w.asc0().set_bit())
    };
    let mut adc = ADC::new(
        dp.ADC1,
        dp.ADC_COMMON,
        &mut rcc.ahb2,
        &mut rcc.ccipr,
        &mut delay,
    );
    let mut vref = adc.enable_vref(&mut delay);
    adc.configure_sequence(&mut a0, Sequence::One, SampleTime::Cycles247_5);
    adc.configure_sequence(&mut vref, Sequence::Two, SampleTime::Cycles247_5);
    let channel = dp.DMA1.split(&mut rcc.ahb1).1;
    let mut transfer = Transfer::from_adc(adc, channel, SAMPLES, DmaMode::Oneshot, false);

    loop {
        let (samples, dma) = transfer.wait();
        let raw = samples[0];
        let duty = u32::from(raw) * u32::from(pwm.get_max_duty()) / 4095;
        pwm.set_duty(duty as _);
        // ADC and DAC both use right-aligned 12-bit values.
        dp.DAC.dhr12r1.write(|w| unsafe { w.dacc1dhr().bits(raw) });
        let _ = write!(
            console,
            "A0={}  VREFINT={}  D6={}%\r\n",
            raw,
            samples[1],
            u32::from(raw) * 100 / 4095
        );
        delay.delay_ms(200_u32);
        transfer = Transfer::from_adc_dma(dma, samples, DmaMode::Oneshot, false);
    }
}
