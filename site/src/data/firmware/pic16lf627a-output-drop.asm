        #include <p16f627a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x41          ; Preload RB0 and RB6 high
        movwf   PORTB
        banksel TRISB
        movlw   0xBE          ; Enable only the two output drivers
        movwf   TRISB
        banksel PORTB
hold    sleep                 ; Keep both outputs at the same logic level
        goto    hold
        end
