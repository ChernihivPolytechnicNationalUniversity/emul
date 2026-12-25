        #include <p16f628.inc>
        __CONFIG 0x3F18
        org 0

        movlw   3             ; Both comparators share RA2 as V+
        movwf   CMCON
        clrf    PORTB
        banksel TRISB
        movlw   b'10111101'
        movwf   TRISB
        banksel PORTB
sample  movlw   0
        btfsc   CMCON,6       ; RA2 > RA0 lights RB1
        iorlw   0x02
        btfsc   CMCON,7       ; RA2 > RA1 lights RB6
        iorlw   0x40
        movwf   PORTB
        goto    sample
        end
