        #include <p16f628.inc>
        __CONFIG 0x3F38
        org 0

        movlw   7
        movwf   CMCON         ; Comparators off
        movlw   0x10
        movwf   PORTA         ; Request a high on RA4
        movlw   0x08
        movwf   PORTB         ; Request a high on RB3
        banksel TRISA
        bcf     TRISA,4
        bcf     TRISB,3
        banksel PORTA
hold    goto    hold
        end
