        #include <p16f628a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x08          ; Only RB3 high
        movwf   PORTB
        banksel TRISB
        bcf     TRISB,3       ; Drive the loaded output
        banksel PORTB
        sleep                 ; Hold the latch while the core sleeps
        goto    $-1
        end
