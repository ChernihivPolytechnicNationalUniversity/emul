        #include <p16f627.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        movlw   0xFC          ; RB0 and RB1 are outputs
        movwf   TRISB
        movlw   0xA8          ; T0CKI rising edges, no prescaler
        movwf   OPTION_REG
        banksel TMR0
        movlw   .254
        movwf   TMR0
copy    movf    TMR0,w
        movwf   PORTB
        goto    copy
        end
