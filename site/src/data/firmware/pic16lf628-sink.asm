        #include <p16f628.inc>
        __CONFIG 0x3F38
        org 0

        movlw   7
        movwf   CMCON         ; Comparators off
        clrf    PORTA
        banksel TRISA
        bcf     TRISA,4       ; RA4 output
        banksel PORTA
sample  movlw   0
        btfsc   PORTB,1       ; Read LS1
        movlw   0x10          ; Release RA4 if high
        movwf   PORTA
        goto    sample
        end
