        #include <p16f627.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        bcf     TRISB,6       ; RB6 output, RB1 still an input
        bcf     OPTION_REG,7  ; Enable PORTB weak pull-ups
        banksel PORTB
sample  movlw   0
        btfsc   PORTB,1
        movlw   0x40          ; Copy RB1 to RB6
        movwf   PORTB
        goto    sample
        end
